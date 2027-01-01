// Worktree Monitor — the assistant's client half.
//
// One header button, one floating panel, and inside it the assistant's own agent card. The card is built by
// app.js's own renderer (conversationHtml / renderConversation), so it is not a lookalike: it has the console,
// the reply box, steering, approvals and the usage readout because it IS one of those cards. This file owns the
// float around it, the alerts list, the watchlist, the scratchpad and the settings.
//
// Loaded as a classic script after app.js, so `$`, `esc`, `conversations`, `conversationHtml` and the rest of app.js's
// top-level bindings are in scope. `state` is the exception and is NEVER read bare: app.js can fail to load and then the
// binding never exists, so every read goes through assistantStateHome() below (bug #23). app.js calls exactly one
// function here: applyAssistant().
(() => {
  "use strict";

  const OPEN_KEY = "wm.assistantOpen";
  // The dock's width, in LAYOUT px — the unit a CSS width is written in — so it means the same thing at every page
  // zoom. The rect this replaced remembered a position and a size for a window that could be dragged anywhere.
  const DOCK_KEY = "wm.assistantWidth";
  const DOCK_MIN = 340;
  // The rail's cap is HALF the window rather than a pixel ceiling: 640 was half of a 1280px window and a third of a
  // 1920px one, so the reader on the wider screen was the one who could not open the transcript. The board's own
  // floor (BOARD_MIN) is the cap's other stop, so a narrow window hands the rail what is left over instead of
  // squeezing the chart, and DOCK_HARD_MIN is where the rail stops being a rail at all.
  const DOCK_SHARE = 0.5;
  const BOARD_MIN = 420;
  const DOCK_HARD_MIN = 240;
  const DOCK_DEFAULT = 480;
  // ---- the frame's other mode: the float ----------------------------------------------------------
  // Which one is on screen is the PANEL's setting (`dockMode` in the panel's own config.json, chosen in
  // Settings → General), not one assistant's: every assistant's pane is drawn the same way, and switching tabs no
  // longer changes it. What the float remembers is its rect, kept beside the rail's width rather than replacing it —
  // switching back to the rail must not lose the width the reader dragged, and switching to the float must not lose
  // the place they left it at.
  const FLOAT_KEY = "wm.assistantFloat";
  const FLOAT_MIN_W = 320;
  const FLOAT_MIN_H = 320;
  // Air kept between the float and every viewport edge, in client px. The float is laid out in the LAYOUT viewport
  // (`documentElement.clientWidth/Height`, which already excludes the classic scrollbar) — see `viewportBox`.
  const FLOAT_EDGE = 8;
  // How far inside the float's bottom-right corner a press still begins a corner resize, in client px. The float and
  // its handle are both ROUND (10px and 9px radii, `overflow: hidden` on the float), so the handle's own box loses its
  // last pixels to the clip: a press on the corner the reader aims at reaches the BOARD under the window, and the
  // resize never starts. This is the band that press has to be claimed in (see the corner zone in the gesture block).
  const FLOAT_GRAB = 6;
  // The floor a corner drag may shrink the open turn's console to: one line of console, the sheet's own base
  // `.job-out { min-height }`. The float's open-turn rule zeroes that on the drawn box, and a console the drag has
  // shrunk is still a console, so this is the floor the gesture keeps rather than a number the box reports.
  const FLOAT_OUT_MIN = 34;

  // ---- the float's two rows: what it remembers, and how it is painted -----------------------------
  const VIEW_KEY = "wm.assistantView";
  // The one-tab record this replaced: a reader who left the float on "chat" or "settings" is moved onto the new
  // shape once, and this key is never written again.
  const TAB_KEY = "wm.assistantTab";
  // The panes that belong to the PANEL, not to one assistant. Role is a library every assistant picks a role from,
  // the watchdog is the panel's own sentry, the Bridge is the panel's one Matrix/Element agent, and Links is the
  // board-wide registry of the references every initiative keeps - none is one session's to own, so all four stay on
  // the float's row. Everything else that used to be here (alerts, watches, messages, the pad) is a session's OWN: it
  // moved into SUBTABS, where each pane is filled for the assistant whose tab it sits in.
  const LISTS = ["role", "initiatives", "watchdog", "bridge", "links"];
  // What a session holds: the card you talk to, how it behaves, the work it is carrying (its queue, its trees) and
  // what it has seen and said (its alerts, watches, messages, pad). Every one of these renders for the ACTIVE
  // session through paneIdFor, so #2's Alerts is #2's list rather than a panel-wide one wearing #2's name.
  const SUBTABS = ["chat", "settings", "queue", "worktrees", "alerts", "watches", "messages", "pad"];
  const FIRST_ASSISTANT = "assistant-1";
  const DEFAULT_VIEW = { assistant: FIRST_ASSISTANT, subTab: SUBTABS[0] };
  // WHICH ASSISTANTS' HARD-RESTART PAIR IS ARMED. One record for the float, not a DOM flag: the Settings pane is
  // rebuilt on every snapshot, and a flag kept on the element would be replaced under the reader's second press. It is
  // cleared whenever the float opens or the reader changes tab — an armed pair is a question about the tab it was
  // asked on — and `armed` is read back by the row's own painter (renderAssistantSettings).
  const hardRestartArmed = new Set();
  // WHICH ASSISTANTS' DELETE IS ARMED, and the dry run that armed it. Same reason as the hard restart's set:
  // the Settings pane is rebuilt on every snapshot, so the question and the archive folder it names have to
  // live in the float's record rather than on a button that a repaint replaces. Cleared with the hard restart's
  // set whenever the tab changes, and on a refusal - a refused delete has nothing left to confirm.
  const deleteArmed = new Map();
  // Every session the page knows about. Before the first /api/assistant answer there is still Assistant #1 — the
  // panel has always had it, and an empty row until a fetch lands reads as a broken float rather than a slow one.
  function sessionRecords() {
    const list = assistantStateHome().assistant?.assistants;
    return Array.isArray(list) && list.length
      ? list
      : [{ id: FIRST_ASSISTANT, name: "Assistant #1", threadId: assistantStateHome().assistantThread || "panel-assistant", rules: [] }];
  }
  const sessionById = (id) => sessionRecords().find((x) => x.id === String(id || "")) || null;
  const assistantIds = () => sessionRecords().map((x) => x.id);
  const tabsNow = () => [...assistantIds(), ...LISTS];
  const isAssistant = (id) => assistantIds().includes(id);
  // The id of a session's own chat or settings pane. #1 keeps the ids the page and the harnesses have always used;
  // a second one is `as-chat-2`, derived from its number rather than stored anywhere.
  const paneIdFor = (id, sub) => (id === FIRST_ASSISTANT ? `as-${sub}` : `as-${sub}-${String(id).replace(/^assistant-/, "")}`);
  // The session whose tab is on screen (a list tab reads as #1, which is what the float opens on), and that
  // session's own chat or settings pane. Every renderer below asks these two instead of a fixed id.
  const activeSessionId = () => (isAssistant(assistantStateHome().assistantView?.assistant) ? assistantStateHome().assistantView.assistant : FIRST_ASSISTANT);
  const hostFor = (id, sub) => document.getElementById(paneIdFor(id, sub));
  // The last session tab the reader was on. A list tab (Alerts, Role, …) is not a session, so the session-owned
  // things — the Role pane's default target, a send from an intro box — fall back to this rather than to #1.
  let lastSession = FIRST_ASSISTANT;

  // The old record was one tab name, where "chat" was the assistant's card and "settings" was a tab of the float's.
  // Both are the session's own row now, so a reader who left the float on either lands where they were. "charter"
  // was this tab under its old name. And since alerts, watches, messages and the pad moved INSIDE the assistant,
  // a remembered "alerts" (or "watches", "messages", "pad") is one of Assistant #1's sub-tabs — the session the
  // float opens on — rather than a tab of its own that no longer exists.
  function legacyView(tab) {
    if (tab === "settings") return { assistant: DEFAULT_VIEW.assistant, subTab: "settings" };
    if (tab === "charter") return { assistant: "role", subTab: DEFAULT_VIEW.subTab };
    if (SUBTABS.includes(tab)) return { assistant: DEFAULT_VIEW.assistant, subTab: tab };
    if (tabsNow().includes(tab)) return { assistant: tab, subTab: DEFAULT_VIEW.subTab };
    return null;
  }
  // {assistant, subTab} is the whole record of where the float is: which session (or list) is the tab on screen, and
  // which of that session's own panes is showing. A name this build no longer carries reads as the default rather
  // than as nothing on screen — including a tab name the previous shape wrote, which goes through legacyView above.
  function readView() {
    try {
      const raw = JSON.parse(localStorage.getItem(VIEW_KEY) || "null");
      if (raw && typeof raw === "object") {
        if (tabsNow().includes(raw.assistant)) {
          return {
            assistant: raw.assistant,
            subTab: SUBTABS.includes(raw.subTab) ? raw.subTab : DEFAULT_VIEW.subTab,
          };
        }
        // A record written while the lists were the float's own tabs: that name is a sub-tab of #1's now.
        return legacyView(raw.assistant) || { ...DEFAULT_VIEW };
      }
      return legacyView(localStorage.getItem(TAB_KEY)) || { ...DEFAULT_VIEW };
    } catch {
      return { ...DEFAULT_VIEW };
    }
  }
  function writeView(view) {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify(view));
    } catch {
      /* a browser with storage off still gets the float; it just forgets where it was */
    }
  }

  // Every move through the float goes through here: one record, written where a reload reads it, then the float
  // repainted from it. Nothing else assigns the view — a press on either row, a jump from the board and the card's
  // own send all land on the same one, so "where the reader was" has a single author.
  function setView(patch, { render = true } = {}) {
    const page = assistantStateHome();
    const next = { ...page.assistantView, ...patch };
    // A TAB ENTERED IS A LIST ENTERED: the Initiatives tab sorts its cards when it is opened (and only then, plus a
    // Refresh and an order switch), so the move is recorded here - the one door every tab change goes through - and
    // the next paint with a document sorts from the store. `initEntry` is the flag the pane's own section declares.
    if (next.assistant === "initiatives" && page.assistantView.assistant !== "initiatives") initEntryPending = true;
    // An armed hard restart is a question the reader has walked out on: changing tab or tab-pane puts every
    // assistant's Cancel/Confirm pair back to a single button before anything repaints.
    if (next.subTab !== page.assistantView.subTab || next.assistant !== page.assistantView.assistant) {
      hardRestartArmed.clear();
      deleteArmed.clear();
    }
    page.assistantView = {
      assistant: tabsNow().includes(next.assistant) ? next.assistant : DEFAULT_VIEW.assistant,
      subTab: SUBTABS.includes(next.subTab) ? next.subTab : DEFAULT_VIEW.subTab,
    };
    writeView(page.assistantView);
    // `lastSession` is what a list tab falls back to: the Role pane edits the session the reader last had open.
    if (isAssistant(page.assistantView.assistant)) lastSession = page.assistantView.assistant;
    if (render) renderAssistant();
    return page.assistantView;
  }

  // THE FLOAT'S HEAD, OWED TO A RELEASE. While a console's corner gesture is live, nothing above that console is drawn
  // (a chip appearing in the title row, a new tab, a renamed session all move the pane below and take the frozen corner
  // with it). The paint is recorded here and drawn once at the release, from public/core/console-grip.js end's deferred flush.
  // One stable function, so the gesture's flush list holds one entry however many times the head was asked to paint.
  let headPaintOwed = false;
  function flushHeadPaint() {
    if (!headPaintOwed) return;
    headPaintOwed = false;
    renderAssistant();
  }
  function deferHeadPaint() {
    headPaintOwed = true;
    globalThis.outGripDefer?.(flushHeadPaint);
  }

  // The buttons and the panes a session needs, created once and then left alone: the button at the head of the row
  // (before the lists, so the sessions always read first) and the pane at the head of the body. This is the whole of
  // "a second assistant shows up in the top tab row" — the records are the source and nothing here knows a number.
  function syncSessionTabs() {
    // A TAB CAN GROW THE ROW ABOVE THE CONSOLE (a new session's button, a renamed label that wraps) and the pane below
    // moves with it, taking the corner a console drag froze. The same deferral the card's own paints use: nothing above
    // the console is drawn until the release (see deferHeadPaint).
    if (globalThis.outGripLive?.()) {
      deferHeadPaint();
      return;
    }
    const row = as$("as-tabs");
    const body = document.querySelector("#assistant .as-body");
    for (const rec of sessionRecords()) {
      if (row) {
        let b = document.querySelector(`#as-tabs [data-as-tab="${rec.id}"]`);
        if (!b) {
          b = document.createElement("button");
          b.type = "button";
          b.dataset.asTab = rec.id;
          const firstList = [...row.querySelectorAll("[data-as-tab]")].find((x) => LISTS.includes(x.dataset.asTab));
          row.insertBefore(b, firstList || null);
        }
        // Written on EVERY paint, not only when the button is created: a renamed assistant has to move its tab label
        // in place. Creating it once and leaving the text alone is how a rename would need a page reload to show.
        b.title = `${rec.name} — a real agent thread of its own (${rec.threadId ?? ""}), running the role it picked`;
        if (b.textContent !== rec.name) b.textContent = rec.name;
      }
      if (body && !document.getElementById(`as-${rec.id}`)) {
        const pane = document.createElement("section");
        pane.className = "as-pane hidden";
        pane.dataset.pane = rec.id;
        pane.id = `as-${rec.id}`;
        for (const sub of SUBTABS) {
          const s = document.createElement("section");
          s.className = `as-subpane${sub === SUBTABS[0] ? "" : " hidden"}`;
          s.dataset.subpane = sub;
          s.id = paneIdFor(rec.id, sub);
          pane.appendChild(s);
        }
        body.insertBefore(pane, body.firstElementChild || null);
      }
      // WHICH ASSISTANT A CHAT PANE DRAWS, on the pane itself. A reply box names its own history by its PANE's owner
      // and its thread (public/app.js assistantOfBox / replyBoxHistoryKey), never by the bare thread: a thread id is
      // derived from the assistant's number and that number comes back after a delete, so two boxes can carry one
      // thread. Written on EVERY pass, not only when the pane is created, because the record's id is what the pane is
      // for and a rename does not move it.
      const chatPane = document.getElementById(paneIdFor(rec.id, "chat"));
      if (chatPane) chatPane.dataset.asChatOwn = rec.id;
    }
    // A record can also LEAVE the roster - the delete control removes one - so the row and the pane follow the
    // list in both directions. Only session-shaped ids are pruned: LISTS (Role, Watchdog, Bridge) are the
    // panel's own and never appear in `assistantIds()`.
    const ids = new Set(assistantIds());
    if (row) {
      for (const b of row.querySelectorAll("[data-as-tab]")) {
        const id = b.dataset.asTab;
        if (!LISTS.includes(id) && !ids.has(id)) b.remove();
      }
    }
    if (body) {
      for (const p of body.querySelectorAll(":scope > .as-pane[data-pane]")) {
        const id = p.dataset.pane;
        if (!LISTS.includes(id) && !ids.has(id)) p.remove();
      }
    }
  }

  // Both rows, and the panes under them, painted from that one record. The second row exists only while a session is
  // the tab on screen — it is that session's Chat and Settings, not a row of the float's — and both of a session's
  // panes follow the one subTab, so a second assistant needs no second row either.
  function paintAssistantTabs() {
    const view = assistantStateHome().assistantView;
    syncSessionTabs();
    for (const b of document.querySelectorAll("#as-tabs [data-as-tab]")) {
      b.classList.toggle("is-on", b.dataset.asTab === view.assistant);
    }
    const subs = as$("as-subtabs");
    if (subs) subs.hidden = !isAssistant(view.assistant);
    for (const b of document.querySelectorAll("#as-subtabs [data-as-subtab]")) {
      b.classList.toggle("is-on", b.dataset.asSubtab === view.subTab);
    }
    for (const p of document.querySelectorAll("#assistant .as-pane")) {
      p.classList.toggle("hidden", p.dataset.pane !== view.assistant);
    }
    for (const p of document.querySelectorAll("#assistant .as-subpane")) {
      p.classList.toggle("hidden", p.dataset.subpane !== view.subTab);
    }
  }
  // ---- end the float's two rows ------------------------------------------------------------------
  // Mirrors lib/assistant/config.js's SPAWN_WATCH_MS: the server escalates a card at two minutes, so the strip
  // and the badges turn amber on the same clock the alert is raised on rather than on a second opinion.
  const SPAWN_WATCH_MS = 120_000;

  // Ticks on a multi-select question outlive a repaint: the alerts pane is rebuilt whenever the assistant's
  // state changes, and a selection that vanishes on the next job event is the same bug as a lost draft.
  const parkedPicks = new Map(); // alert id -> Set(choice index)
  // "(Recommended)" is the gateway's decoration, not part of the label an answer needs to send.
  const stripRecommended = (c) => String(c).replace(/\s*\(Recommended\)\s*$/i, "");

  const as$ = (id) => document.getElementById(id);

  // One line, at most n characters, for a prompt shown inside a control: a card's prompt can be 2,000
  // characters and a strip row is one line.
  const oneLine = (s, n = 90) => {
    const t = String(s ?? "").replace(/\s+/g, " ").trim();
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  };
  // The waiting time as the strip states it, in the card's own units: "48s", "3m12s".
  const waited = (ms) => fmtDur(Math.max(0, Number(ms) || 0));

  function readFlag(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v == null ? fallback : v === "1";
    } catch {
      return fallback;
    }
  }
  function writeFlag(key, on) {
    try {
      localStorage.setItem(key, on ? "1" : "0");
    } catch {
      /* a browser with storage off still gets the panel; it just forgets where it was */
    }
  }
  function readDockWidth() {
    try {
      const w = Number(localStorage.getItem(DOCK_KEY));
      return Number.isFinite(w) && w > 0 ? w : null;
    } catch {
      return null;
    }
  }
  function writeDockWidth(w) {
    try {
      localStorage.setItem(DOCK_KEY, String(Math.round(w)));
    } catch {
      /* not fatal */
    }
  }
  // The float's rect, remembered per browser beside the rail's width. A record with any of the four numbers missing is
  // not a rect: it reads as nothing remembered, and the float opens at its default place rather than at half a frame.
  function readFloatRect() {
    try {
      const r = JSON.parse(localStorage.getItem(FLOAT_KEY) || "null");
      if (!r || typeof r !== "object") return null;
      if (!["x", "y", "w", "h"].every((k) => Number.isFinite(Number(r[k])))) return null;
      return { x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h) };
    } catch {
      return null;
    }
  }
  function writeFloatRect(r) {
    try {
      localStorage.setItem(FLOAT_KEY, JSON.stringify(r));
    } catch {
      /* not fatal */
    }
  }
  // ---- the page's state, read through one door ---------------------------------------------------
  // THE LAST BARE READ OF `state` ON THE PAGE (bug #23). public/app.js DECLARES the page's shared `state`, and the six
  // lines at the end of this block write the assistant's own fields onto it at this file's own load. The shell loads
  // this file AFTER app.js on purpose, but a page served while the panel is coming back up can have /app.js fail
  // outright, and then the binding never exists: client.log 2026-12-31T01:01:58.119Z carries
  // `Uncaught ReferenceError: state is not defined (assistant.js:342)`, thrown before anything on this surface drew.
  // So the name is read HERE and nowhere else - the shape public/board/bugs.js (bugStateHome) and public/turns.js
  // (turnState) took in row 1708: the page's own state when it exists, and a hold of this file's own when it does not.
  // Load order stops mattering, and no function below reads `state` bare.
  //
  // THE HOLD CARRIES app.js's initial values for the fields this file reads, and nothing more. In particular it does
  // NOT carry assistantOpen, assistantView, assistantWidth or assistantFloat: app.js's literal has no such keys and
  // the six lines below are what create them, so a page with no app.js runs the same fallbacks an ordinary page runs
  // instead of taking a different branch. The three localStorage-backed folds (expandedProjects, collapsedRoots,
  // collapsedFixed) start empty here for the same reason app.js's own empty board does: nothing has been stored that
  // the page could have read yet.
  let assistantStateHold = null;
  function assistantStateHome() {
    if (typeof state !== "undefined" && state && typeof state === "object") return state;
    if (!assistantStateHold) {
      assistantStateHold = {
        assistant: null,
        assistantThread: "panel-assistant",
        assistantThreads: ["panel-assistant"],
        settings: {},
        rows: new Map(),
        projects: new Map(),
        jobs: new Map(),
        expanded: new Set(),
        expandedProjects: new Set(),
        collapsedRoots: new Set(),
        collapsedJobs: new Set(),
        collapsedFixed: new Set(),
        turnOpen: new Map(),
        turnPage: new Map(),
        replyDrafts: {},
        codeBoxOpen: new Set(),
        haHit: { thread: null, id: null, until: 0 },
        haHitTimer: null,
      };
    }
    return assistantStateHold;
  }
  // ---- end the page's state, read through one door ------------------------------------------------

  // The assistant's own fields on that object. app.js reads assistantThread in three places (the board excludes it,
  // the reply route is chosen by it, and a missing card is repainted into the float). ONE RESOLUTION FOR ALL SIX:
  // they run once, in this one breath, so the object they land on cannot change underneath them.
  {
    const page = assistantStateHome();
    page.assistant = page.assistant || null;
    page.assistantThread = page.assistantThread || "panel-assistant";
    page.assistantOpen = page.assistantOpen ?? readFlag(OPEN_KEY, false);
    page.assistantView = page.assistantView || readView();
    // The width the reader last dragged the rail to. Nothing else about the rail is remembered: it is docked, so there
    // is no position to restore and no size but the column's width. The float has its own record, `assistantFloat`, and
    // the two are kept apart on purpose - a mode switch is not a reason to lose either one.
    page.assistantWidth = page.assistantWidth ?? readDockWidth();
    page.assistantFloat = page.assistantFloat ?? readFloatRect();
  }

  // ---- the frame: the docked rail and the floating window -------------------------------------

  // The width the rail is drawn at: the remembered one, clamped. The cap is half the window, measured in the same
  // layout px the width is stored in, so a zoomed page cannot hand the rail more of the window than it would at 100%
  // - and on a window too narrow for both floors the board's 420px is the one that holds, because the board is what
  // the row is for.
  // ---- dock width: the one clamp ---------------------------------------------------------------
  // LAYOUT px in, LAYOUT px out: the unit a style width is written in and the unit the reader's number is stored in.
  function clampDockWidth(want, vw, z) {
    const layout = Math.max(0, Math.floor((vw || 0) / (z || 1)));
    // Half the window is the cap, and the board's floor is the second stop: the two meet at an 840px window, and
    // below it the board keeps its 420px while the rail takes what is left. DOCK_HARD_MIN is the only bound that
    // wins over the board's floor, because a rail narrower than that is not one.
    const cap = Math.max(DOCK_HARD_MIN, Math.min(Math.floor(layout * DOCK_SHARE), layout - BOARD_MIN));
    const lo = Math.min(DOCK_MIN, cap);
    return Math.max(lo, Math.min(Number(want) || DOCK_DEFAULT, cap));
  }
  // ---- end dock width --------------------------------------------------------------------------

  function dockWidth() {
    const { vw } = viewportBox();
    return clampDockWidth(assistantStateHome().assistantWidth, vw, zoomScale());
  }

  // The rail's geometry: its width, and the height of the window below the topbar. It is ONE of the frame's two
  // painters — `applyFrame` is the entry point that decides which one runs — and it is the default one: the rail is
  // what a reader who never touches the setting keeps.
  // The topbar is MEASURED rather than assumed — it wraps to a second row on a narrow window — and the rail is
  // pinned under it with `position: sticky`, so the board scrolls while the rail stays put.
  function paintDock() {
    const el = as$("assistant");
    if (!el) return;
    const z = zoomScale();
    const { vh } = viewportBox();
    const top = document.querySelector(".topbar")?.getBoundingClientRect().height || 0;
    const h = Math.max(240, vh - top);
    el.style.width = `${dockWidth()}px`;
    el.style.top = cssPx(top, z);
    el.style.height = cssPx(h, z);
    // The row the rail is docked in has to be at least as tall as the rail, or `position: sticky` runs out of
    // containing block at the end of a short board and the rail slides up under the topbar. A board taller than
    // the window is unaffected: this is a floor, not a height.
    const shell = el.parentElement;
    if (shell) shell.style.minHeight = cssPx(h, z);
  }

  // ---- which frame is on screen: the rail, or the float -------------------------------------------
  //
  // The frame is ONE CHOICE FOR THE WHOLE PANEL: `state.settings.dockMode` — "docked" | "floating", out of the
  // panel's own config.json, chosen in Settings → General. It used to be each assistant's own field; the move made
  // it one key, so this reader asks that key and nothing else and every assistant's pane is drawn the same way.
  // `docked` is the default AND what an absent key means, so a panel that has never chosen draws the rail it
  // always did. The tab the reader is on therefore no longer decides the frame — it only decides whose content the
  // pane shows — which is why `frameSessionId` is still here: `applyFrame` uses it to notice a tab change and
  // re-place the float for the new pane.
  const frameSessionId = () => (isAssistant(assistantStateHome().assistantView?.assistant) ? assistantStateHome().assistantView.assistant : lastSession);
  const dockModeOf = () => (String(assistantStateHome().settings?.dockMode || "") === "floating" ? "floating" : "docked");
  const floating = () => dockModeOf() === "floating";

  // ---- one-time: the per-assistant frame becomes the panel's one key -------------------------------
  //
  // Until this build each assistant carried its own `dock` in its own settings file. The frame is one key now, so
  // the value is ADOPTED rather than dropped: the server still serves the map of values previous builds wrote
  // (`state.assistant.dock`, empty for ever once this has run), and the assistant whose tab is on screen is the one
  // asked — the frame the reader is actually looking at is the one the panel keeps. Where two assistants disagreed
  // the other value goes, and the General row's help says so. The write lands in the panel's config.json; the
  // server retires every per-assistant key in the same answer, so the map cannot outlive this call.
  let dockAdopted = false;
  function adoptDockFromSettings() {
    const page = assistantStateHome();
    if (dockAdopted || !page.settings || typeof page.settings !== "object") return;
    if (page.settings.dockMode === "docked" || page.settings.dockMode === "floating") {
      dockAdopted = true;
      return;
    }
    const legacy = page.assistant && page.assistant.dock;
    if (!legacy || typeof legacy !== "object" || !Object.keys(legacy).length) return;
    dockAdopted = true;
    const shown = frameSessionId();
    const value = legacy[shown] === "floating" ? "floating" : "docked";
    // The page's own copy first, so the very first paint draws the frame the reader has been looking at …
    page.settings = { ...page.settings, dockMode: value };
    // … then the write. A failed save leaves `dockAdopted` false and the old map in place, so the next page load
    // tries again rather than pretending the value was carried.
    asPost("/api/settings/general", { dockMode: value, from: shown }).catch(() => {
      dockAdopted = false;
    });
  }
  // A remembered number, or the fallback for anything that is not one: a style length must never be `NaNpx`.
  const finite = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

  // The float's geometry: the rect the reader left it at, clamped to the window. A measured client rect is VISUAL px
  // while a length written to `style` is LAYOUT px, so every length is divided by the page zoom (see `cssPx`); the box
  // is the same LAYOUT viewport the dock measures its column against, so the two modes agree about where the edges are.
  // The minimum is the float's own (320) rather than the rail's floor: a window may be narrower than the rail's band.
  function placeFloat() {
    const el = as$("assistant");
    if (!el) return;
    const { vw, vh } = viewportBox();
    const z = zoomScale();
    const r = assistantStateHome().assistantFloat || null;
    const maxW = Math.max(FLOAT_MIN_W, vw - 2 * FLOAT_EDGE);
    const maxH = Math.max(FLOAT_MIN_H, vh - 2 * FLOAT_EDGE);
    const w = Math.max(FLOAT_MIN_W, Math.min(finite(r?.w, Math.round(vw * 0.42)), maxW));
    const h = Math.max(FLOAT_MIN_H, Math.min(finite(r?.h, Math.round(vh * 0.8)), maxH));
    const x = Math.max(FLOAT_EDGE, Math.min(finite(r?.x, vw - w - FLOAT_EDGE), vw - w - FLOAT_EDGE));
    const y = Math.max(FLOAT_EDGE, Math.min(finite(r?.y, Math.round(vh * 0.1)), vh - h - FLOAT_EDGE));
    el.style.left = cssPx(x, z);
    el.style.top = cssPx(y, z);
    el.style.width = cssPx(w, z);
    el.style.height = cssPx(h, z);
    el.style.right = "auto";
    el.style.bottom = "auto";
  }

  // The frame, written here and nowhere else. `docked` hands the geometry to the rail (the stylesheet's sticky column
  // and `paintDock`); `floating` takes the pane out of the row and gives it the rect. Two modes, one entry point: a
  // load, a tab change, a resize and the settings row all land here, so the geometry cannot outlive the setting that
  // chose it. `force` re-lays a mode that has not changed (an open, a resize); the class and the titles are written
  // either way, because they are what the stylesheet and the reader's cursor read.
  let frameMode = null;
  let frameId = null;
  function applyFrame(force = false) {
    const el = as$("assistant");
    if (!el) return;
    const id = frameSessionId();
    const mode = dockModeOf();
    const moved = mode !== frameMode || id !== frameId;
    frameMode = mode;
    frameId = id;
    el.classList.toggle("is-floating", mode === "floating");
    const split = as$("as-split");
    if (split) split.title = mode === "floating" ? "drag to resize the floating assistant (320 px minimum)" : "drag to resize the assistant's column (340 px minimum, half the window at most)";
    // The bar is the float's handle and nothing in the rail: a title says so where the cursor turns into a move.
    const bar = el.querySelector(".as-bar");
    if (bar) bar.title = mode === "floating" ? "drag to move the floating assistant" : "";
    if (!moved && !force) return;
    const shell = el.parentElement;
    // A closed pane measures nothing: the class is what it opens with, and the geometry is written on the way in
    // (`toggleAssistant` -> here, forced).
    if (el.hidden) {
      if (shell) shell.style.minHeight = "";
      return;
    }
    if (mode === "floating") {
      // The row is the board's again: the float is out of flow, so nothing may hold the rail's height for it.
      if (shell) shell.style.minHeight = "";
      placeFloat();
    } else {
      // The float's lengths must not survive into a sticky column: `left` on a sticky element is a sticky OFFSET, so
      // a rail carrying the last float's x would sit a few hundred pixels in from its own edge — the frame disagreeing
      // with the setting it was drawn from.
      el.style.left = "";
      el.style.right = "auto";
      el.style.bottom = "auto";
      paintDock();
    }
    // The pane's box just changed shape: the room goes to the open turn's console, not to the space above it.
    queueSlackPaint();
  }

  // The box the rail is measured against: the LAYOUT viewport — `documentElement.clientWidth/Height`, which
  // already excludes the classic scrollbar. It is deliberately not `visualViewport`: a classic scrollbar shrinks
  // the visual viewport by its own width (11px on this machine), so a rail sized against it would be narrower
  // than the row it is docked in.
  function viewportBox() {
    const doc = document.documentElement;
    return {
      vw: doc.clientWidth || window.innerWidth,
      vh: doc.clientHeight || window.innerHeight,
    };
  }

  // The page zoom this panel applies to `documentElement` (`applyZoom` in app.js, persisted in `wtgui.zoom`).
  //
  // It scales LAYOUT, not client coordinates: `getBoundingClientRect()` and `clientX/Y` are already VISUAL px
  // (a 480px-wide float measures 528 at 110%, and `elementFromPoint(168, …)` — 3px inside its visual edge —
  // hits its grab), while a length written to `style.left`/`style.width` is LAYOUT px and renders `zoom`× larger.
  // Writing a measured client length straight back into the style therefore made every gesture zoom-scaled: at
  // 110% the first move of a corner grab jumped the frame a tenth of its own size, its corner sat 148px past the
  // cursor, and a 150px drag carried the frame 135px outside the window. Divide every written length by this.
  function zoomScale() {
    const z = parseFloat(getComputedStyle(document.documentElement).zoom);
    return Number.isFinite(z) && z > 0 ? z : 1;
  }

  // A client-pixel length as a CSS length for this zoom.
  function cssPx(v, z) {
    return `${v / (z || 1)}px`;
  }

  // The chat's scroll box: the card's body, and the only thing in the float that scrolls.
  const chatBody = (id = activeSessionId()) => {
    const host = hostFor(id, "chat");
    return host ? host.querySelector(":scope > .job > .job-body") : null;
  };

  // Which turn takes the room the float gains. A taller panel used to hand the extra height to the spacer above the
  // turns — blank background between the card's head and the first turn — while the thing the reader is reading, the
  // open turn's console, stayed at its 230px cap. The room goes to the LOWEST open turn (the newest one they have
  // open, i.e. the one at the foot of the transcript); with nothing open there is no console on the page to grow, so
  // nothing is marked and the spacer keeps owning the slack until a turn opens (a resize gesture opens the newest —
  // see `openNewestTurn`).
  let slackQueued = false;
  // The lowest open turn: the newest one the reader has open, i.e. the turn at the foot of the transcript.
  function slackTurn() {
    const body = chatBody();
    if (!body) return null;
    const open = [...body.querySelectorAll(":scope > .turn:not(.folded)")];
    return open.length ? open[open.length - 1] : null;
  }
  function paintSlackTurn() {
    slackQueued = false;
    const body = chatBody();
    if (!body) return;
    const target = slackTurn();
    for (const t of body.querySelectorAll(":scope > .turn")) t.classList.toggle("is-slack", t === target);
  }
  // The console that turn draws: the box a resize hands its room to. Null with every turn folded, when no console is
  // on the page at all, and before the card exists.
  function slackConsole() {
    return slackTurn()?.querySelector(":scope > .out-wrap > .out-box > .job-out") || null;
  }
  // The console's own floor, read off the drawn box rather than assumed: `.job-out` carries a base `min-height` in
  // the sheet, and a box that reports none (the float's open-turn rule zeroes it) falls back to `FLOAT_OUT_MIN` so the
  // drag still stops with a console on screen.
  function consoleFloor(out) {
    const min = out ? parseFloat(getComputedStyle(out).minHeight) : NaN;
    return Number.isFinite(min) && min > 0 ? min : FLOAT_OUT_MIN;
  }
  // The console's height for a corner drag: what it had when the press landed, plus the height the FRAME really
  // gained (measured back after the clamp), and never under the console's own floor. Monotonic in the gain by
  // construction, which is what a resize has to be: the box the reader is reading may not shrink while they pull the
  // corner open. It is written by the gesture rather than handed to `.is-slack`'s `flex: 1 1 auto`, because that flex
  // only grows into FREE space - an overflowing transcript has none, so the console kept its content height and a
  // WIDER frame rewrapped that content into fewer lines: measured 132.5 -> 98px while a +200x+150 drag made the panel
  // bigger. The same arithmetic run backwards is what shrinks it, so both directions are honest.
  function consoleDragHeight(start, gained, floor) {
    const lo = Number.isFinite(Number(floor)) && Number(floor) > 0 ? Number(floor) : FLOAT_OUT_MIN;
    return Math.max(lo, Number(start) + Number(gained));
  }
  function queueSlackPaint() {
    if (slackQueued) return;
    slackQueued = true;
    requestAnimationFrame(paintSlackTurn);
  }

  // The newest turn, opened through the board's own toggle, so the room a resize creates has a console to land in.
  // Guarded: a folded turn's console is not on the page at all, and the reader who folded everything gets one turn
  // back rather than a blank panel.
  function openNewestTurn() {
    const body = chatBody();
    if (!body) return;
    const turns = [...body.querySelectorAll(":scope > .turn")];
    if (!turns.length) return;
    if (turns.some((t) => !t.classList.contains("folded"))) return;
    const head = turns[turns.length - 1].querySelector("[data-toggle-turn]");
    const key = head && head.dataset ? head.dataset.toggleTurn : null;
    if (key && typeof toggleTurn === "function") toggleTurn(key);
  }

  // ---- the header's turn search: one box in the title row, one read of the store behind it -----------------
  //
  // WHY A READ AND NOT A FILTER. The card on screen holds five turns (`wtTurnFold.PER_PAGE`) and the console's
  // tail, and the reader who remembers a phrase from forty turns back is asking about text the page does not
  // hold. So the box asks the server: /api/assistant/search, routes/assistant-search.js over
  // lib/assistant/search.js, which reads the SAME job store the card was built from - `prompt`, `finalMessage`
  // and `lines[]` - and answers `matched` beside `displayed` so the count can never imply the list is complete.
  // The query's meaning (a space means AND, every term a case-insensitive substring, a double quoted phrase kept
  // together, metacharacters escaped) is public/core/link-search.js in both places - the server's match and the
  // mark inside the turn - so a hit cannot mean one thing here and another in the count.
  //
  // THE CORPUS IS EVERY ASSISTANT. The box used to send the open tab's id, so a phrase in Assistant #2's turns was
  // invisible while #1 was selected. The request no longer names an assistant: the server searches each assistant's
  // own threads and merges the lists into one ordered index at query time, and every hit says which assistant it
  // belongs to. A row therefore names its assistant, and a press lands the panel on THAT assistant's tab, in the
  // card of the thread the turn is on, with the turn in view and ringed. Nothing is copied: the turns already live
  // in one store, and the merge is an array of references built while answering.
  //
  // WHAT A HIT DOES. `revealSearchHit` puts the turn in front of the reader through the card's OWN paging:
  // wtTurnFold.reveal picks the page the turn lives on, unfolds it and writes the page offset, so the repaint
  // below is the ordinary one; then the matched text is marked inside the turn. The results are a fixed popover
  // under the box, so no result can ever add a line to the title row.
  //
  // ONE PRESS, ONE MATCH. A "match" is one FIELD of one turn - the prompt, the reply, or one console line - and
  // the keyboard steps THOSE, not the five turns they may belong to: a filter that hits five rows of one turn
  // is five presses, and the count beside the box reads "1 of 5" ... "5 of 5" for it exactly as it does for five
  // turns. The count and the footer are ONE readout (public/core/search-count.js, `wtSearchCount`), so the header
  // cannot divide a total the footer contradicts. The turns a match belongs to are still mapped
  // (public/core/search-items.js) for the ring round the whole message and for the footer's secondary turn count.
  //
  // WHY THE LIST STAYS OPEN WHILE STEPPING. A press keeps the popover up: its footer is half of the count's
  // promise - "5 hits matched, 5 displayed, in 1 turn" beside "2 of 5" - and a footer that vanished on the first press
  // would be the same two-numbers-in-one-view defect in another form. The matched WORD is centred in the band below
  // the list on every press, so the highlight stays readable with the list still standing.
  //
  // THE ORDER OF THE LIST. The server sends the matches in the cap's own preference (your input, then replies, then
  // console lines) because that is what survives the ten-row cap, not the order a reader walks them in. The list is
  // ordered here instead, by public/core/search-items.js's `order`: one item (message) per group, newest first by
  // the item's newest row, and the rows inside an item in reading order - prompt, console lines, reply - so a
  // message still reads top to bottom and a Down walks backwards in time. Equal timestamps break by the assistant
  // and the conversation's own numbering, so a tie cannot shuffle between paints. The header, the footer and the
  // amber note all divide the SAME ordered list: the walk's total is its length, and the footer's "displayed" is
  // that length. Each item is introduced by its own header and never followed by one, so the last row before the
  // footer is a result and not a title with nothing under it.
  //
  // THE COST OF ONE ANSWER. The server caps the rows it answers (SEARCH_LIMIT) and builds the excerpt only for those,
  // and the page draws exactly those rows: a filter that matches thousands of turns never becomes thousands of
  // nodes, and the count's `matched` is the honest total of everything the store held. The input stays responsive
  // because the read is debounced and every answer but the newest keystroke's is dropped (`searchSeq`).
  //
  // A MOUSEDOWN OUTSIDE CLOSES IT. The box and the list are the two places a press belongs to the search; anywhere
  // else - the transcript below, another pane of this float, the board - closes the list and drops the highlight,
  // while the FILTER stays in the box so the next keystroke or Down asks the same question again. The decision is
  // taken on mousedown, through public/core/search-dismiss.js, so a drag that starts inside the results never
  // closes them, and a click on a row still selects it.
  //
  // ALSO TRUE: Ctrl+Q lands in the box from anywhere in the panel with the text it already holds selected
  // (typing replaces the last filter); Escape clears the filter and leaves the caret in the box; every step key WRAPS
  // at both ends, and docs/assistant-search-keys.md states it for the reader.
  const SEARCH_DEBOUNCE = 200;
  const SEARCH_LIMIT = 10;
  // THE CEILING IS MEASURED, NOT A ROUND NUMBER (queue row 1639). This fetch carried a fixed 8,000 ms while a COLD
  // search with the page's own parameters (q=turn&scope=all&limit=30) measured 8,464 ms on this host against a warm
  // 1,716 ms - so the box declared a failure for a query the panel was answering, six percent outside its own bound.
  // 20,000 ms is the bound this read states and keeps: above twice the worst cold arm this row reproduced, still
  // BOUNDED rather than an infinite wait, and the popover prints the elapsed seconds against it while it waits
  // (public/core/search-popover.js `waitText`), so a slow answer is visible progress rather than a dead box.
  const SEARCH_TIMEOUT_MS = 20000;
  const SEARCH_WAIT_TICK_MS = 250;
  // A wait shorter than this is not drawn at all: the answer that beats it clears the note before it is painted.
  const SEARCH_WAIT_FIRST_MS = 300;
  let searchTimer = null;
  let searchSeq = 0;
  let searchHits = [];
  // The same hits grouped into the turns they belong to, and the turn each hit belongs to (parallel to
  // searchHits), so the ring, the footer's turn count and a result row can name the message.
  let searchItems = [];
  let searchHitItem = [];
  // The row the reader is standing on: an index into searchHits, -1 before an answer.
  let searchHitAt = -1;
  // THE WALK HAS ONE DIRECTION PER KEY, and no memory of how far it has come: Enter is a step forward on EVERY press
  // (row 1605, reversing the land rule 3.63.8 shipped), Shift+Enter a step back, and only a CLICK on a result row
  // lands. There is no "has it moved yet" flag any more - the answer that stepped and then landed was the bug.
  //
  // WHAT THE CARD IS DRAWING, while a search is live: `{assistant, thread}`, the card the walk has pointed its reader
  // at. It is the hit's own thread, which is the assistant's current thread almost always; a hard restart can leave a
  // thread behind that the search still reads, and this is what keeps that transcript on screen for the walk instead
  // of the card silently reverting to the newest thread. A cleared search forgets it.
  let searchCardThread = null;
  // The last step's own answer about the card: `{at, placed, why}`. A step that could not place its word says so on
  // the row it is standing on rather than looking like a press that did nothing.
  let searchPlaced = null;
  let searchOut = null;
  let searchShownQuery = "";
  // `mine` is the default corpus (a reader's searches usually ask about what he wrote); the choice persists in this
  // browser under SEARCH_SCOPE_KEY, which `wireSearch` reads back at boot and the chip's press writes.
  let searchScope = "input";
  // The popover, the keyboard walk and the scroller follow are ONE module for BOTH header searches
  // (public/core/search-popover.js). This bar supplies the hits, the readout and the rows; the module owns the
  // element's life, its placement, the keys, the count's DOM, which row is current and the follow through
  // public/core/search-scroll.js. Mounted on the first `wireSearch()` (the nodes exist by then) and kept.
  let mountedSearchBar = null;
  function searchBar() {
    if (mountedSearchBar) return mountedSearchBar;
    const mod = globalThis.wtSearchPopover;
    const input = as$("as-search-q");
    const pop = as$("as-search-pop");
    if (!mod || typeof mod.mount !== "function" || !input || !pop) return null;
    mountedSearchBar = mod.mount({
      input,
      pop,
      count: as$("as-search-n"),
      // The INPUT's own rect, not the whole `.as-search` span: the span also holds the count and the scope chip, so
      // anchoring to it put a 250px popover's left edge 140px left of a 55px box (and, on a wide bar, at the pane's
      // own edge). The module opens the popover at this box's left edge and grows it rightwards from there.
      anchor: input,
      readout: searchReadout,
      current: () => searchHitAt,
      onStep: stepSearch,
      // Enter is the walk's forward step, on every press (row 1605). It is wired to the same function ArrowDown is,
      // so there is no branch here to answer a landing with: a click on a row is what lands.
      onOpen: enterSearch,
      // Ctrl+Enter / Cmd+Enter (row 1633): answer the turn the walk stands on by pressing that turn's OWN reply
      // arrow - the chip is the single writer of the handle, so the keyboard and the mouse take one path.
      onReply: replySearchHit,
      onEscape: escapeSearch,
      // The popover's own x: the same close Escape performs, because a reader pressing a close control means the
      // search, not the box's text.
      onClose: escapeSearch,
      onDismiss: dismissSearch,
      onType: () => armSearch(),
      // A click on a row LANDS on that row: the card opens on the word and the list gets out of the way. This is the
      // ONE way to land - the keyboard's four keys all step.
      onPick: (at) => {
        revealSearchHit(at);
      },
    });
    return mountedSearchBar;
  }

  // One readout, one source. `searchReadout` is the ONLY place the header and the footer get their numbers:
  // public/core/search-count.js turns the rows the box steps plus the server's own counts into the header text
  // ("2 of 5"), the footer text ("5 hits matched, 5 displayed, in 1 turn") and the title. A page that counted the
  // turn list here and the hits there is what printed "1 of 1" beside "5 hits matched" - so the total comes from
  // `searchHits`, and the turn count is secondary text the footer carries.
  function searchReadout() {
    const out = searchOut || {};
    const query = String(out.query || "");
    const mod = globalThis.wtSearchCount;
    if (mod && typeof mod.readout === "function") {
      // The count is hidden until a filter exists - "0 of 0" beside an empty box is noise - and the MODULE paints
      // that visibility from this flag, so the bar keeps its own rule while the writing lives in one place.
      return { ...mod.readout({ hits: searchHits, matched: out.matched, turns: out.turns, at: searchHitAt }), query, hidden: !query };
    }
    // A page that did not load the module still draws its counts rather than nothing: the numbers are the same
    // arithmetic, minus the module's wording. It is a degraded path, not a second source the page may choose.
    const total = searchHits.length;
    const matched = Number(out.matched) || 0;
    const current = total ? Math.min(total, Math.max(1, searchHitAt + 1)) : 0;
    return {
      current,
      total,
      matched,
      displayed: total,
      turns: Number(out.turns) || 0,
      capped: matched > total,
      text: `${current} of ${total}`,
      foot: `${matched} ${matched === 1 ? "hit" : "hits"} matched, ${total} displayed`,
      title: "Up and Down step one match per press, Enter steps forward too, a click opens the turn it is in",
      query,
      hidden: !query,
    };
  }

  // The count beside the box: "n of N", N being the matching ROWS the box steps through, n the one the reader
  // is standing on. The hit counts stay on the element (and in its title) because the cap is a fact the count
  // must not hide: a list that stopped short says so in amber, and the footer says how many matched and how many
  // are on hand. `data-search-total` is the number the header divides; it is also the footer's `displayed`.
  function paintSearchCount() {
    const el = as$("as-search-n");
    if (!el) return;
    const bar = searchBar();
    if (bar) {
      bar.paintCount();
      return;
    }
    // The module missing is a build error, not a state to design for; the count still paints from the same readout.
    const c = searchReadout();
    el.dataset.searchCurrent = String(c.current);
    el.dataset.searchTotal = String(c.total);
    el.dataset.searchMatched = String(c.matched);
    el.dataset.searchDisplayed = String(c.displayed);
    el.dataset.searchTurns = String(c.turns);
    el.dataset.searchQuery = String(c.query || "");
    el.hidden = Boolean(c.hidden);
    el.textContent = c.hidden ? "" : c.text;
    el.classList.toggle("is-capped", Boolean(c.capped));
    if (c.title) el.title = c.title;
    else el.removeAttribute("title");
  }

  // Which assistant a thread belongs to: its current thread, or one a hard restart left behind. This is what a
  // result row names and what a press switches the panel to, so it is one resolver rather than two guesses.
  function assistantIdOfThread(thread) {
    const t = String(thread || "");
    if (!t) return null;
    const rec = sessionRecords().find((r) => r.threadId === t || (Array.isArray(r.previousThreads) && r.previousThreads.includes(t)));
    return rec ? rec.id : null;
  }

  // The name a row prints. The server puts it on the hit (`assistant`, from the record it searched); a hit from an
  // older answer, or one the page mapped itself, falls back to the session record - so a row can never be anonymous
  // while the panel knows whose turn it is.
  function searchAssistantName(hit) {
    const named = String(hit?.assistant || "").trim();
    if (named) return named;
    const id = assistantIdOfThread(hit?.thread) || String(hit?.assistantId || "").trim();
    return id ? sessionById(id)?.name || id : "";
  }

  // One result row: WHOSE turn it is, where the hit is (the reader's input, the reply, or the console line's own
  // kind) and a one-line window with the match marked. The window is built by the server and split into
  // before/hit/after there, so this never re-finds a match with a second regex that could disagree. The row carries
  // the HIT it stands for (its press opens that match) and the TURN it belongs to, and the standing row is marked -
  // the list, the ring and the count agree about where the reader is. The assistant's name is on EVERY row because
  // the corpus is every assistant's turns: two hits from two assistants have to be told apart at a glance. The row's
  // age is its OWN (a console line from an hour into a turn is an hour old); which message it belongs to is the item
  // header above it, so the two facts are said once each.
  function searchHitHtml(hit, index, itemAt) {
    const where = hit.field === "input" ? "you" : hit.field === "reply" ? "reply" : String(hit.kind || "tool");
    const who = searchAssistantName(hit);
    const when = searchAge(hit.at);
    const lead = hit.lead ? "..." : "";
    const tail = hit.tail ? "..." : "";
    const marked = hit.hit ? `<mark class="as-search-mark">${esc(hit.hit)}</mark>` : "";
    const current = index === searchHitAt;
    return (
      `<button type="button" class="as-search-row${who ? " as-search-row-who" : ""}${current ? " is-current" : ""}" data-search-hit="${index}" data-search-item="${itemAt}" data-assistant="${esc(hit.assistantId || assistantIdOfThread(hit.thread) || "")}"` +
      `${current ? ' aria-current="true"' : ""} title="open this turn in ${esc(who || "its assistant")}'s card">` +
      `${who ? `<span class="as-search-who mono">${esc(who)}</span>` : ""}` +
      `<span class="as-search-where mono">${esc(where)}</span>` +
      `<span class="as-search-meta mono">${esc(when)}</span>` +
      `<span class="as-search-snip">${lead}${esc(hit.before)}${marked}${esc(hit.after)}${tail}</span>` +
      `</button>`
    );
  }

  // One item's head: whose message the rows under it belong to, which message, when it last did something, and how
  // many of its rows matched. It is drawn BEFORE the item's rows and never after them - a title with no rows under
  // it reads as one more, empty result - so the last row before the footer is always a result.
  function searchItemHtml(item) {
    if (!item) return "";
    const who = searchAssistantName(item.hits[0]);
    const ordinal = searchTurnOrdinal(item.hits[0]);
    const when = searchAge(item.stamp);
    const rows = item.hits.length;
    const meta = [who, ordinal ? `turn ${ordinal}` : "", when, rows > 1 ? `${rows} rows` : ""].filter(Boolean).join(" - ");
    if (!meta) return "";
    return `<div class="as-search-item mono">${esc(meta)}</div>`;
  }

  function renderSearchPop(out) {
    const pop = as$("as-search-pop");
    if (!pop) return;
    const bar = searchBar();
    const hits = searchHits;
    if (!out || !out.matched || !hits.length) {
      if (bar) bar.hide();
      else {
        pop.hidden = true;
        pop.innerHTML = "";
      }
      return;
    }
    // The footer is the readout's own sentence, so it cannot print a total the header contradicts: the header's
    // "n of N" divides the same N the footer calls "displayed". The cap keeps its note; the turn count is the
    // secondary clause.
    const c = searchReadout();
    const foot =
      `<div class="as-search-more mono">${esc(c.foot)}` +
      `${c.capped ? " - your own input is kept when the cap bites" : ""}</div>`;
    // One header per item, then that item's rows in reading order. The order the rows are drawn in IS the order the
    // walk steps: the index each row carries is its position in `searchHits`, incremented as the items are walked, so
    // a press cannot open a row the list drew somewhere else.
    const parts = [];
    if (searchItems.length) {
      let at = 0;
      for (let i = 0; i < searchItems.length; i += 1) {
        parts.push(searchItemHtml(searchItems[i]));
        for (const hit of searchItems[i].hits) {
          parts.push(searchHitHtml(hit, at, i));
          at += 1;
        }
      }
      // A hit the map could not place (no thread or no id) is not on a message: draw the flat list rather than lose
      // a row the header is counting.
      if (at !== hits.length) parts.length = 0;
    }
    if (!parts.length) for (let i = 0; i < hits.length; i += 1) parts.push(searchHitHtml(hits[i], i, 0));
    if (bar) bar.show(parts.join("") + foot);
    else {
      pop.innerHTML = parts.join("") + foot;
      pop.hidden = false;
      placeSearchPop();
    }
  }

  // Under the box, the box's own left edge first and never off the screen: the popover is wider than the box, so it
  // grows RIGHTWARDS from that edge; the width narrows rather than sliding the list back under the pane. The
  // arithmetic is public/core/search-popover.js's `placeGeometry`, one pure function both header searches use; this
  // keeps the old read of the two nodes for a page that did not load the module.
  function placeSearchPop() {
    const bar = searchBar();
    if (bar) return bar.place();
    return null;
  }

  function clearSearchMarks() {
    for (const mark of document.querySelectorAll("mark.as-search-mark")) {
      if (!mark.parentNode) continue;
      mark.replaceWith(...mark.childNodes);
    }
  }

  // Empty the popover and the count, leave the box's text alone: this is what a re-search or a scope change does
  // before its own answer lands.
  function clearSearch() {
    searchHits = [];
    searchItems = [];
    searchHitItem = [];
    searchHitAt = -1;
    // A cleared search is a card back on its own thread: the walk may have been showing a thread a restart left
    // behind, and the assistant's Chat is its current one again the moment the search ends.
    const card = searchCardThread;
    searchCardThread = null;
    searchPlaced = null;
    searchOut = null;
    searchShownQuery = "";
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    // A cleared search is not waiting on anything: the tick that would have painted progress against a question the
    // reader has since withdrawn stops with it (queue row 1639).
    endSearchWait();
    const pop = as$("as-search-pop");
    if (pop) {
      const bar = searchBar();
      if (bar) bar.hide();
      else {
        pop.hidden = true;
        pop.innerHTML = "";
      }
    }
    clearSearchMarks();
    paintSearchCurrent();
    paintSearchCount();
    if (card && card.thread && sessionById(card.assistant)?.threadId !== card.thread) renderAssistantChat(card.assistant);
  }

  function clearSearchAll() {
    const input = as$("as-search-q");
    if (input) input.value = "";
    clearSearch();
  }

  function armSearch(delay = SEARCH_DEBOUNCE) {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = null;
      runSearch();
    }, delay);
  }

  // The hits grouped into the turns they belong to, and the turn each hit belongs to. `searchHits` is already in the
  // walk's order (public/core/search-items.js's `order`), so group() keeps the items in that order and each item's
  // hits in reading order - the list, the ring, the footer's turn count and the walk all speak one list.
  function regroupSearch() {
    searchItems = globalThis.wtSearchItems ? globalThis.wtSearchItems.group(searchHits) : [];
    searchHitItem = [];
    for (let i = 0; i < searchItems.length; i += 1) {
      for (let k = 0; k < searchItems[i].hits.length; k += 1) searchHitItem.push(i);
    }
  }

  // THE WAIT, DRAWN WHILE IT HAPPENS (queue row 1639). The popover used to hold nothing until an answer or a timeout,
  // so a long wait read as a dead box and the timeout read as a broken panel. One note line, ticking against the bound
  // the read really uses, is the whole change: it is cleared by the answer's own `show` (which clears the note), by a
  // new keystroke's `clearSearch`, and by the failure sentence below.
  let searchWait = null;
  function beginSearchWait() {
    endSearchWait();
    const pop = as$("as-search-pop");
    if (!pop) return;
    const startedAt = Date.now();
    const draw = () => {
      const mod = globalThis.wtSearchPopover;
      const line = mod && typeof mod.waitText === "function" ? mod.waitText(Date.now() - startedAt, SEARCH_TIMEOUT_MS) : `searching... ${Math.floor((Date.now() - startedAt) / 1000)}s`;
      const bar = searchBar();
      if (bar) {
        // A popover that is CLOSED is opened on the wait: the reader asked a question, and the line that says the
        // question is being worked on belongs where the answer will land.
        if (!bar.isOpen()) bar.show("");
        bar.note(line);
      } else {
        pop.innerHTML = `<div class="as-search-more mono">${esc(line)}</div>`;
        pop.hidden = false;
        placeSearchPop();
      }
    };
    // NOTHING IS DRAWN FOR THE FIRST THIRD OF A SECOND: a warm answer lands in about 2 ms (measured 1,716 ms cold, 8 ms
    // warm behind the panel's read cache), and a progress line that flashes on every keystroke is churn the reader did
    // not ask for. Past that, the wait is real and it is drawn, once, then once a tick.
    searchWait = { startedAt, first: null, timer: null };
    searchWait.first = setTimeout(() => {
      if (!searchWait) return;
      searchWait.first = null;
      draw();
      searchWait.timer = setInterval(draw, SEARCH_WAIT_TICK_MS);
    }, SEARCH_WAIT_FIRST_MS);
  }
  function endSearchWait() {
    if (!searchWait) return;
    if (searchWait.first) clearTimeout(searchWait.first);
    if (searchWait.timer) clearInterval(searchWait.timer);
    searchWait = null;
  }

  // One read. `seq` is the whole guard against a slow answer for `app` landing after a fast one for `app.js`: the
  // answer that is not the latest keystroke's is dropped, not drawn over the newer one.
  async function runSearch() {
    const input = as$("as-search-q");
    if (!input) return null;
    const q = String(input.value || "").trim();
    if (!q) {
      clearSearch();
      return null;
    }
    const seq = ++searchSeq;
    // No assistantId: the corpus is EVERY assistant's turns (the server searches each one's own threads and merges
    // them into one ordered index), so the open tab no longer decides what is findable. The cap is the render's
    // too - the answer holds at most SEARCH_LIMIT rows and the popover draws exactly those.
    const params = new URLSearchParams({ q, scope: searchScope, limit: String(SEARCH_LIMIT) });
    let out = null;
    try {
      beginSearchWait();
      const r = await apiFetch(`/api/assistant/search?${params.toString()}`, {}, { timeoutMs: SEARCH_TIMEOUT_MS });
      endSearchWait();
      if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
      out = await r.json();
    } catch (err) {
      endSearchWait();
      if (seq !== searchSeq) return null;
      searchHits = [];
      searchItems = [];
      searchHitItem = [];
      searchHitAt = -1;
      searchOut = null;
      searchShownQuery = q;
      clearSearchMarks();
      paintSearchCurrent();
      const pop = as$("as-search-pop");
      if (pop) {
        // A TIMEOUT SAYS WHAT IT IS (queue row 1639). "it may be restarting" was the transport's wording for every
        // slow route, and it sent the reader looking for a bounce that never happened: the measured cause is the panel
        // answering its own multi-megabyte reads on the same loop. The sentence names the bound this read used and
        // the one press that retries, and any other failure keeps its own words.
        const words = String(err?.message || err);
        const why = /did not answer within/.test(words)
          ? `no answer in ${Math.round(SEARCH_TIMEOUT_MS / 1000)}s - the panel is still answering its own board reads; press Enter to ask again`
          : words;
        pop.innerHTML = `<div class="as-search-more mono">search failed: ${esc(why)}</div>`;
        pop.hidden = false;
        placeSearchPop();
      }
      paintSearchCount();
      return null;
    }
    endSearchWait();
    if (seq !== searchSeq) return null;
    const answered = Array.isArray(out.hits) ? out.hits : [];
    // The server's order is the CAP's preference (what survives ten rows), not the walk's: order the list here, by
    // the clock, newest message first with its rows in reading order. `matched` and `turns` stay the server's own
    // counts over every match, and the walk's total is this list's length, so the header, the footer and the amber
    // note keep dividing one list.
    searchHits = globalThis.wtSearchItems?.order ? globalThis.wtSearchItems.order(answered) : answered;
    searchOut = out;
    regroupSearch();
    // An answer makes its FIRST row current: the count reads "1 of N" and the first press of Down is the second
    // row, exactly as the reader expects. Nothing scrolls until they press - a keystroke must not throw the
    // transcript around - but the row is highlighted if it is on the page already.
    searchHitAt = searchHits.length ? 0 : -1;
    searchPlaced = null;
    searchShownQuery = String(out.query || q);
    paintSearchCount();
    renderSearchPop(out);
    paintSearchCurrent();
    // A new answer is drawn from its first row: the popover may still hold the scroll of the list it replaced, so
    // the row the count is standing on is put back in view rather than left above the fold.
    if (searchHitAt >= 0) keepSearchRowVisible();
    return out;
  }

  const conversationsByThread = (thread) => conversations().find((c) => c.thread === thread) || null;

  function searchTurnOrdinal(hit) {
    const conv = conversationsByThread(hit?.thread);
    if (!conv) return 0;
    const i = conv.turns.findIndex((t) => t.id === hit.id);
    return i >= 0 ? i + 1 : 0;
  }

  function searchAge(at) {
    const ms = Date.now() - Number(at || 0);
    if (!Number.isFinite(ms) || Number(at) <= 0) return "";
    if (ms < 60000) return "now";
    const m = Math.floor(ms / 60000);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h`;
    const d = Math.floor(h / 24);
    return d < 30 ? `${d}d` : `${Math.floor(d / 30)}mo`;
  }

  // Mark the first place one of the query's TERMS appears inside `scope`: the same parser the server matched with
  // (public/core/link-search.js), so the mark lands on a word the search actually required rather than on the whole
  // phrase a two word query never asked to be adjacent. TEXT nodes only, walked in order, so the mark can never
  // rewrite a tag or an attribute: the renderer already escaped the prompt, and this keeps the same promise. Returns
  // the mark it made (or null), because the caller brightens THAT one - on a step inside one turn, the first mark in
  // the message can be the row before the one now current.
  function markInsideTurn(scope, query) {
    const parsed = globalThis.wtLinkSearch?.parseQuery(query);
    if (!scope || !parsed || !parsed.re) return null;
    const pattern = parsed.re;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !pattern.test(node.nodeValue)) return NodeFilter.FILTER_SKIP;
        if (node.parentElement && node.parentElement.closest("mark.as-search-mark")) return NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const m = pattern.exec(node.nodeValue);
      if (!m || !m[0].length) continue;
      const range = document.createRange();
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const mark = document.createElement("mark");
      mark.className = "as-search-mark";
      try {
        range.surroundContents(mark);
        return mark;
      } catch {
        return null;
      }
    }
    return null;
  }

  // The turn element a hit lives in, if the card draws it right now. A turn on another page of its card is not in
  // the DOM until `revealSearchHit` has repainted; asking for it again after the repaint is the honest answer. The
  // assistant comes from the THREAD (its current one or a thread a restart left behind), never from the open tab:
  // a cross-assistant hit has to be looked for in its own assistant's card.
  function turnElementFor(hit) {
    if (!hit) return null;
    const targetId = assistantIdOfThread(hit.thread) || activeSessionId();
    const host = hostFor(targetId, "chat");
    const card = host?.querySelector(`.job[data-thread="${CSS.escape(hit.thread)}"]`);
    return card?.querySelector(`[data-turn="${CSS.escape(hit.id)}"]`) || null;
  }

  // Where inside a turn the hit's text lives, so a step inside ONE turn brightens the row the hit names instead of
  // the first matching text in the message. The rows are the ones the card draws: the prompt rides the turn's head
  // as `.turn-prompt-inline` (public/turns.js), and every console line is a `.jl[data-lid]` row
  // (public/core/console-format.js). A hit whose row is not drawn (a tool line older than the console's window, or a
  // reply the panel only knows from the terminal event) answers the turn itself and leaves the excerpt to say where.
  function hitScopeIn(turnEl, hit) {
    if (!turnEl || !hit) return turnEl;
    if (hit.field === "input") return turnEl.querySelector(".turn-prompt-inline, .turn-prompt") || turnEl;
    if (hit.lid != null && hit.lid !== "") {
      for (const row of turnEl.querySelectorAll("[data-lid]")) {
        if (String(row.dataset.lid) === String(hit.lid)) return row;
      }
    }
    return turnEl;
  }

  // Which row the reader is standing on, drawn once so every surface agrees: the turn gets `.is-search-current` (a
  // readable ring around the whole message, all of its rows), the mark inside it gets `.is-current` (brighter than a
  // plain hit's mark), the row the hit names gets `.is-search-current-row` (the console draws a tool CALL as a folded
  // group row - "cat" and a chevron, with the command in `data-ltext` - so a hit on that line has no visible text to
  // mark and the row's amber edge is what says where the walk is standing), and the result row of that hit is marked
  // `aria-current`. No scroll happens here: this repaint runs while the reader is typing, and it must not move the
  // transcript under them. The LIST's own scroller is the walk's business (`keepSearchRowVisible`), and a new answer
  // calls it once after this paint.
  function paintSearchCurrent() {
    // THE LIST IS PAINTED FIRST, and the CARD only when its turn can be found. A repaint that lands between the press
    // and this call (a fold the press opened, a console re-laid a frame later) can leave the turn's node gone for an
    // instant; wiping the card's paint then would take the ring, the word and the row's edge off the screen and put
    // nothing back. So the old paint stands until a paint can find the turn it belongs to.
    const bar = searchBar();
    // Which row of the LIST is current: the shared module marks it (`.is-current` plus aria-current) from the
    // `current` accessor this bar supplied, so the assistant's list and the Hot Agent list mark rows the same way.
    bar?.markCurrent();
    // A STEP THAT COULD NOT PLACE ITS WORD says so on the row it is standing on (see `searchPlaced`): the press that
    // moves the count and leaves the card alone is the defect this walk exists to fix, so the row owns the reason.
    // Every row's own tooltip is put back first, so the note cannot outlive the row it was written for.
    if (bar) {
      for (const row of bar.rows()) {
        if (!row.classList.contains("is-unplaced")) continue;
        row.classList.remove("is-unplaced");
        if (row.dataset.searchTitle) row.title = row.dataset.searchTitle;
      }
      const standing = bar.rowAt(searchHitAt);
      const miss = searchPlaced && searchPlaced.at === searchHitAt && !searchPlaced.placed ? String(searchPlaced.why || "") : "";
      if (standing && miss) {
        if (standing.title && !standing.dataset.searchTitle) standing.dataset.searchTitle = standing.title;
        standing.classList.add("is-unplaced");
        standing.title = `this hit could not be placed on the card: ${miss}`;
      }
    }
    const hit = searchHits[searchHitAt];
    if (!hit) {
      for (const el of document.querySelectorAll(".turn.is-search-current")) el.classList.remove("is-search-current");
      for (const mark of document.querySelectorAll("mark.as-search-mark.is-current")) mark.classList.remove("is-current");
      for (const row of document.querySelectorAll(".is-search-current-row")) row.classList.remove("is-search-current-row");
      return null;
    }
    const turnEl = turnElementFor(hit);
    if (!turnEl) return null;
    for (const el of document.querySelectorAll(".turn.is-search-current")) if (el !== turnEl) el.classList.remove("is-search-current");
    for (const mark of turnEl.querySelectorAll("mark.as-search-mark.is-current")) mark.classList.remove("is-current");
    for (const row of document.querySelectorAll(".is-search-current-row")) row.classList.remove("is-search-current-row");
    turnEl.classList.add("is-search-current");
    const scope = hitScopeIn(turnEl, hit);
    if (scope && scope !== turnEl) scope.classList.add("is-search-current-row");
    // The mark is the one the reveal made. A repaint of the card (a streamed line, a fold) drops the mark with the
    // node, and the ring would then sit round a turn with nothing lit inside it: put the mark back on the row the
    // hit names before brightening it.
    let mark = turnEl.querySelector("mark.as-search-mark.is-current") || turnEl.querySelector("mark.as-search-mark");
    if (!mark) mark = markInsideTurn(scope, searchShownQuery || String(hit.hit || ""));
    if (mark) mark.classList.add("is-current");
    return turnEl;
  }

  // The popover's OWN scroller follows the highlight. The list is a fixed popover with its own scroll (`.as-search-pop`
  // is a flex column, `overflow-y: auto`, and placeSearchPop caps its height), so a row the keyboard stepped to past
  // its bottom edge is a row the reader cannot see while the header goes on counting. The arithmetic - nearest edge
  // in, one row per press, a row taller than the band keeping its top, and the way back up retracing the way down -
  // is public/core/search-scroll.js, which is a pure function with a test; this reads the two nodes and hands them
  // over. It moves the popover and nothing else: no transcript, no page, no focus, no height.
  function keepSearchRowVisible() {
    const bar = searchBar();
    if (bar) return bar.follow();
    return null;
  }

  // ---- putting the WORD in front of the reader --------------------------------------------------------------
  // THE BAND, NOT THE TURN. A step used to mark the hit and leave the transcript exactly where it was (only the
  // popover's own list followed), and Enter centred the TURN. Both are the same defect from the reader's side: the
  // card was opened with the golden mark off screen, and the context around the word could not be read. Every press
  // now places the MARK - its own centre - at the centre of the band a reader can see: the card's own scroller,
  // minus whatever the fixed search popover covers at the top. The arithmetic is public/core/search-reveal.js
  // (`band`, `target`, `place`), which is a pure function with a test; this reads the three nodes and hands them over.
  //
  // WHICH SCROLLER. The assistant float scrolls its own `.job-body` (`overflow: auto`), so the page does not move: a
  // step belongs to the card the reader is reading. A card drawn anywhere the PAGE scrolls (no scrollable ancestor)
  // falls back to the window, and then the page is what moves - the honest answer, because there is nothing else to
  // move.
  function cardScroller(turnEl) {
    for (let el = turnEl ? turnEl.parentElement : null; el && el !== document.body; el = el.parentElement) {
      const style = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
      const overflow = style ? String(style.overflowY || "") : "";
      if (!/auto|scroll|overlay/.test(overflow)) continue;
      if (Number(el.scrollHeight) - Number(el.clientHeight) < 2) continue;
      return el;
    }
    return null;
  }

  // ONE MATCH, in front of the reader: the assistant whose turn it is, the page that turn lives on (through the same
  // reveal the board's jump and the toast use), the turn unfolded if it was folded, the fold that hides the match
  // opened (and only that fold), the match marked inside its own row, and the word placed in the band.
  //
  // THE FOLDS ON THE PATH are the console's own: a call row whose `.tgrp-out` is `hidden`, a stored result under
  // `.call-body`, a file's text under `.code-body`, a long fence under `.md-fence-body`. All four hide their body
  // with `hidden` and all four open from one control in the row, so the page walks up from the match, hands the
  // chain to public/core/search-reveal.js (`foldsToOpen`: the shut ones and only those) and presses the outermost
  // shut head first - a group's own head opens every box inside its row in the same press (public/board/
  // click-router.js). A sibling group, another turn, and the card's paging are never touched.
  //
  // ACROSS ASSISTANTS. A hit may belong to an assistant whose tab is not the one on screen, so the tab switch comes
  // FIRST: the panel moves to that assistant's Chat, the card is repainted for that thread, and only then is the
  // turn looked for. A step that CROSSED to another assistant's card has no "their place" left in it, and the word
  // is placed in that card's band like any other press.
  //
  // Returns whether the match was marked - false when the turn is gone from the store or the text is not on the page
  // (a tool line older than the console's window, or a turn on a thread a hard restart left behind that the card does
  // not draw), which the row's own marked excerpt still answers.
  const FOLD_BODIES = ":scope > .tgrp-out, :scope > .tgrp-body, :scope > .call-body, :scope > .md-fence-body, :scope > .code-body";
  const FOLD_HEADS = "[data-tgrp-call], [data-tgrp-more], [data-call-fold], [data-md-fence], [data-code-fold]";
  const FOLD_KINDS = [
    ["tgrp-out", "group"],
    ["tgrp-body", "group"],
    ["call-body", "call"],
    ["md-fence-body", "fence"],
    ["code-body", "box"],
  ];

  // Every fold between the turn and the row holding the match, OUTERMOST first, each with the head that opens it.
  // Only the path is read: a fold the match is not inside cannot appear here, which is what keeps the answer to
  // `foldsToOpen` from ever naming a sibling row.
  function foldChainFor(row, turnEl) {
    const chain = [];
    for (let el = row; el && el !== turnEl && turnEl.contains(el); el = el.parentElement) {
      const body = el.querySelector ? el.querySelector(FOLD_BODIES) : null;
      if (!body) continue;
      const kind = FOLD_KINDS.find(([cls]) => body.classList.contains(cls));
      chain.push({
        kind: kind ? kind[1] : "fold",
        key: String(el.dataset.callKey || el.dataset.gstate || el.dataset.tgrp || el.dataset.codeKey || ""),
        open: !body.hidden,
        head: el.querySelector(FOLD_HEADS),
      });
    }
    return chain.reverse();
  }

  // The fold that hides the match, opened - and only that one. Returns the keys it pressed, so a caller (or a
  // verifier) can say what moved. A press that rebuilds a group replaces the row, so the row is re-found by its lid
  // on the next pass; four passes is more than the console's deepest nesting (group, call, box).
  function unfoldRowFor(hit, turnEl) {
    const reveal = globalThis.wtSearchReveal;
    const pressed = [];
    for (let pass = 0; pass < 4; pass += 1) {
      const row = hitScopeIn(turnEl, hit);
      if (!row || row === turnEl) break;
      const chain = foldChainFor(row, turnEl);
      const plan = reveal && typeof reveal.foldsToOpen === "function" ? reveal.foldsToOpen(chain) : [];
      if (!plan.length) break;
      const shut = chain.filter((fold) => !fold.open && fold.head);
      const outer = shut[0];
      if (!outer) break;
      pressed.push(outer.key || outer.kind);
      outer.head.click();
    }
    return pressed;
  }

  // The mark placed in the band, in the card's own scroller when it has one. Returns `{how, ...}` so the caller can
  // tell the two apart: a placement inside the card must not move the page, and a placement of the page IS the page
  // moving. Null when the mark or the module is missing.
  function placeMarkInBand(turnEl, mark, pop) {
    const reveal = globalThis.wtSearchReveal;
    if (!reveal || !mark) return null;
    const box = cardScroller(turnEl);
    if (box) {
      const out = reveal.place(box, pop, mark);
      // A PLACED WORD IS NOT A READER FOLLOWING THE TAIL. The card's book says whether the body is at its foot, and
      // its settle pass two frames later drags a following body back to the bottom - which undoes this placement and
      // is why a step could land its word behind the list. One record, the same call the panel makes when it parks a
      // body mid-history, and the word stays where the press put it.
      if (typeof noteCardBodyScroll === "function") noteCardBodyScroll(box, 0);
      // AND THE PANE STOPS FOLLOWING ITS TAIL. A card whose latch is armed (the reader sent something) re-pins itself
      // to the foot at every settle, which drags the word a press just centred straight back down - the same fight as
      // above, one frame later, and the reason a step could land its word behind the list. A press that puts the word
      // in the band IS the reader up past the tail, so the latch's own scroll rule is told exactly that: the door a
      // reader's own scroll uses, not a second writer.
      if (typeof followTailEvent === "function") {
        followTailEvent(box, "scroll", {
          thread: box.closest?.(".job[data-thread]")?.dataset?.thread || null,
          gap: box.scrollHeight - box.scrollTop - box.clientHeight,
        });
      }
      return out ? { how: "card", ...out } : null;
    }
    const out = reveal.placeWindow(pop, mark);
    return out ? { how: "window", ...out } : null;
  }

  // EVERY STEP PUTS THE WORD IN THE BAND, AND KEEPS TRYING UNTIL IT IS. The synchronous placement a press makes is the
  // one the reader sees when the card is already laid out; this is the pass that copes with the frames where it is not
  // (a fold opened by the press, a card rebuilt a moment ago, a scroller whose reach still reads zero). It repaints the
  // walk's ring and row first, so the mark it places is on the node the reader is looking at, and it stops as soon as
  // the word is inside the band - or when the frames run out, leaving the last placement standing rather than a timer
  // that outlives the reader's interest.
  function placeWordSoon(hitAt, pop, frames = 12) {
    if (typeof requestAnimationFrame !== "function") return;
    const tick = (left) => {
      requestAnimationFrame(() => {
        if (!searchHits.length || searchHitAt !== hitAt) return;
        const reveal = globalThis.wtSearchReveal;
        const live = turnElementFor(searchHits[hitAt]);
        if (!live) {
          if (left > 0) tick(left - 1);
          return;
        }
        paintSearchCurrent();
        const liveMark = live.querySelector("mark.as-search-mark.is-current");
        placeMarkInBand(live, liveMark || live, pop);
        const scroller = cardScroller(live);
        const settled = Boolean(reveal && typeof reveal.shows === "function" && liveMark && scroller && reveal.shows(scroller, pop, liveMark));
        if (!settled && left > 0) tick(left - 1);
      });
    };
    tick(frames);
  }

  // ONE MATCH, in front of the reader. `keepList` is the keyboard's case: the popover stays up because its footer is
  // half the count's promise, so the band starts under it. A CLICK lands (`keepList` false): the list hides first,
  // which is why the word is centred in the whole card for it.
  //
  // EVERY STEP MOVES THE CARD, and a step that cannot says why (row 1605). The order is the reader's: the assistant
  // whose turn it is, then the thread the card draws, then the page and the fold that hold the turn, then the row the
  // word is in, then the word in the band. The old order looked for the turn before the tab had switched, and gave up
  // with a silent `return false` when it was not drawn - a press that moved the count and left the card where it was.
  function revealSearchHit(hitAt, { keepList = false } = {}) {
    const hit = searchHits[Number(hitAt)];
    if (!hit) return false;
    searchHitAt = Number(hitAt);
    const targetId = assistantIdOfThread(hit.thread) || String(hit.assistantId || "").trim() || activeSessionId();
    // 1. THE THREAD THE CARD DRAWS. Almost always the hit's own thread, because that is the assistant's current one;
    //    a thread a hard restart left behind is drawn by name for as long as this search lives (see searchCardThread).
    searchCardThread = { assistant: targetId, thread: String(hit.thread || "") };
    // 2. THE PAGE AND THE FOLD, through the card's own book: `wtTurnFold.reveal` is what the board's jump and the
    //    toast use - the page the turn lives on, unfolded, written BEFORE the repaint that draws it. It is written
    //    before the tab switch on purpose: the switch repaints the card, and a card repainted twice per press (once
    //    on the old book, once on the new one) restores its own scroll in between and leaves the word where the last
    //    restore put it. One write, one paint.
    const conv = conversationsByThread(hit.thread);
    if (conv) wtTurnFold.reveal(assistantStateHome(), conv.thread, conv.turns, hit.id);
    // 3. THE ASSISTANT, then the repaint. A hit may belong to an assistant whose tab is not the one on screen, so the
    //    panel moves to that tab; the card that draws the turn is the card that tab owns.
    if (targetId !== activeSessionId()) setView({ assistant: targetId, subTab: "chat" });
    else if (assistantStateHome().assistantView?.subTab !== "chat") setView({ subTab: "chat" });
    renderAssistantChat(targetId);
    // The popover gets out of the way for a click, and stays for a step (its footer is half the count's promise).
    const pop = as$("as-search-pop");
    const popOpen = Boolean(pop && !pop.hidden);
    if (pop && !keepList) {
      const bar = searchBar();
      if (bar) bar.hide();
      else pop.hidden = true;
    }
    // 5. THE TURN. One repaint is the second try: the card may have been drawing the other thread when this press
    //    arrived (the pick below is settled now), and a card whose signature agrees costs nothing to ask twice.
    let turnEl = turnElementFor(hit);
    if (!turnEl && conv) {
      renderAssistantChat(targetId);
      turnEl = turnElementFor(hit);
    }
    if (!turnEl) {
      // THE TURN IS NOT DRAWN. Move the CARD anyway - into its own scroller's band, at the head - and put the reason
      // on the row the walk is standing on: a press that moves only the count is the defect this walk exists to fix.
      const host = hostFor(targetId, "chat");
      const card = host?.querySelector(`.job[data-thread="${CSS.escape(String(hit.thread || ""))}"]`) || host?.querySelector(".job");
      const pageY = window.scrollY;
      if (card) card.scrollIntoView({ block: "start" });
      if (window.scrollY !== pageY) window.scrollTo({ top: pageY });
      searchPlaced = {
        at: searchHitAt,
        placed: false,
        why: !host
          ? "the panel has no card for that assistant"
          : !conv
            ? "the store no longer holds that turn"
            : "that turn is not drawn in its card",
      };
      paintSearchCount();
      paintSearchCurrent();
      if (keepList) keepSearchRowVisible();
      return false;
    }
    // THE ROW, UNFOLDED - before the mark, so the rows a press just drew are the rows that carry it.
    unfoldRowFor(hit, turnEl);
    turnEl = turnElementFor(hit) || turnEl;
    clearSearchMarks();
    const mark = markInsideTurn(hitScopeIn(turnEl, hit), searchShownQuery || String(hit.hit || ""));
    const pageY = window.scrollY;
    // THE WORD, IN THE BAND. Every press - an arrow step, an Enter, a Shift+Enter, a click - brings the matched word
    // itself into view, centred in what the reader can see. When the text is not drawn at all (a line older than the
    // console's window) the TURN is what goes in the band, ring first: the reader still gets the right message, and
    // the row says the word itself is not on the page.
    const bandPop = keepList && popOpen ? pop : null;
    const placed = mark ? placeMarkInBand(turnEl, mark, bandPop) : null;
    const turnPlaced = placed || placeMarkInBand(turnEl, turnEl, bandPop);
    if (!turnPlaced) turnEl.scrollIntoView({ block: "center" });
    // THE CARD IS NOT ALWAYS LAID OUT WHEN THE PRESS ARRIVES. A fold this press opened re-lays the console in the frames
    // after the click, and a rebuild writes the new body BEFORE it is laid out - so the scroller's reach can read as
    // zero and the placement clamps to the top of the card, which is the word behind the list. So the placement is
    // asked again on the next frames, until the word is really in the band (public/core/search-reveal.js `shows`) or
    // the handful of frames is spent. The ring and the row's edge are painted in the same pass, on the nodes standing
    // then, so a repaint between the press and that frame cannot leave the walk marked on a node nobody can see.
    placeWordSoon(searchHitAt, keepList ? (pop && !pop.hidden ? pop : null) : null);
    // The reveal can still move the window through the card's own pager or a fold; put it back where the reader had
    // it, unless the window is the scroller that was just placed.
    if (turnPlaced?.how !== "window" && window.scrollY !== pageY) window.scrollTo({ top: pageY });
    searchPlaced = {
      at: searchHitAt,
      placed: Boolean(mark),
      why: mark ? "" : "the word is not drawn in that row, so the turn is ringed instead",
    };
    paintSearchCount();
    paintSearchCurrent();
    // The list follows the walk: the popover's own scroller is moved so the row the keyboard is standing on is fully
    // visible, one row per press, in either direction.
    if (keepList) keepSearchRowVisible();
    return Boolean(mark);
  }

  // One press, one MATCH. Down and Up move the current match through the rows the answer listed - five rows of ONE
  // turn are five presses, because the count says "5" and the keyboard has to reach every one of them - and WRAP at
  // both ends (docs/assistant-search-keys.md states it): Down on the last row lands on the first, Up on the first
  // lands on the last. A press that arrives while a NEW filter is still being read answers THAT filter and lands on
  // its first row: stepping the previous answer would print a count beside a box that no longer says the same thing.
  // Enter comes through here too (see `enterSearch`), so every keyboard press takes this one path.
  function stepSearch(delta) {
    const q = String(as$("as-search-q")?.value || "").trim();
    // The answer on screen is not the box's text yet: the debounce has not fired, or it fired and the answer is in
    // flight. Either way the press belongs to the new filter, not to the old list.
    if (searchTimer || (q && q !== searchShownQuery)) {
      if (searchTimer) {
        clearTimeout(searchTimer);
        searchTimer = null;
      }
      if (!q) {
        clearSearch();
        return;
      }
      runSearch().then((out) => {
        if (!out || !searchHits.length) return;
        searchHitAt = 0;
        revealSearchHit(0, { keepList: true });
      });
      return;
    }
    if (searchHits.length) {
      const walk = globalThis.wtSearchCount?.step;
      if (typeof walk !== "function") return;
      searchHitAt = walk(searchHitAt, delta, searchHits.length);
      revealSearchHit(searchHitAt, { keepList: true });
      return;
    }
    if (!q) return;
    runSearch().then((out) => {
      if (!out || !searchHits.length) return;
      searchHitAt = 0;
      revealSearchHit(0, { keepList: true });
    });
  }

  // Enter: ONE RULE, ONE ANSWER (row 1605, REVERSING the land rule 3.63.8 shipped in public/core/search-reveal.js
  // `enterAction`). Enter is the walk's forward step, on EVERY press - the first one after a filter, the third one
  // after two Downs, the one after a Shift+Enter - so the press that used to land on the current row and close the
  // list now steps to the next match with the list still up. Nothing here reads a flag about how far the walk has
  // come, because there is no flag any more: the second Enter that opened the second result instead of stepping to
  // the third was this branch answering a landing. A CLICK on a result row is the only landing left
  // (`revealSearchHit` without `keepList`), and Shift+Enter is the walk's step back, which the popover wires itself
  // (public/core/search-popover.js `keyIntent`).
  function enterSearch() {
    stepSearch(1);
  }

  // Ctrl+Enter: THE TURN THE WALK STANDS ON IS ANSWERED (row 1633). The press is that turn's OWN reply arrow
  // (public/turns.js `replyTurnChipHtml`, routed by public/board/conversation.js's document listener), never a
  // `@turn` line this bar writes itself: the chip is the single writer of the handle, so the keyboard and a mouse
  // press on the arrow produce the same text, the same hint and the same caret. The turn is opened and placed the
  // way a step places it, with the list KEPT - the reader walks with Enter and answers with Ctrl+Enter without the
  // search closing under him.
  //
  // THE GUARDS, each where the fact lives:
  //   * no row standing is the popover's own guard (it knows which row is current) and it says so there;
  //   * a turn whose head draws no arrow - a run that has not said anything, so there is no line to pin - has
  //     nothing to press, and it ANSWERS with its reason instead of inserting a handle that names nothing;
  //   * a filter that has not answered yet is not this row's answer: the press names Enter rather than replying to
  //     the previous filter's row under the new filter's count.
  function replySearchHit(row) {
    const bar = searchBar();
    // Every press starts from a clean popover: the reason the LAST press could not answer must not outlive it.
    bar?.clearNote();
    const query = String(as$("as-search-q")?.value || "").trim();
    if (searchTimer || (query && query !== searchShownQuery)) {
      bar?.note("the box's filter has not answered yet - press Enter for its first match, then Ctrl+Enter answers it");
      return false;
    }
    const stood = Number(row?.dataset?.searchHit);
    const hitAt = Number.isFinite(stood) ? stood : searchHitAt;
    const hit = searchHits[hitAt];
    if (!hit) {
      bar?.note("no result is standing yet - press Down to walk to one, then Ctrl+Enter answers it");
      return false;
    }
    // The turn, opened and placed exactly as a step opens it, and the list kept so the walk can carry on.
    revealSearchHit(hitAt, { keepList: true });
    const turnEl = turnElementFor(hit);
    if (!turnEl) {
      bar?.note(`that turn is not drawn in its card, so it has no arrow to press${searchPlaced?.why ? ` (${searchPlaced.why})` : ""}`);
      return false;
    }
    const chip = turnEl.querySelector("[data-reply-turn]");
    if (!chip) {
      bar?.note("that turn has no reply arrow: it has drawn no line a reply can point at yet");
      return false;
    }
    // EXACTLY A MOUSE PRESS. The chip's own click reaches the document listener public/board/conversation.js binds -
    // which writes the handle at the caret and stops the press before the head's fold - because that is the press.
    chip.click();
    return true;
  }

  // Escape: the filter goes and the caret STAYS IN THE BOX, so the next filter can be typed without reaching for
  // Ctrl+Q again. The rail's own Escape closes the whole panel; a reader clearing the box means the box, not the
  // panel - so this stops the event where it is.
  function escapeSearch() {
    clearSearchAll();
    as$("as-search-q")?.focus({ preventScroll: true });
  }

  // A mousedown OUTSIDE the box and outside the list: the reader has gone somewhere else, so the list closes and the
  // highlight goes with it. The FILTER stays in the box - the text is the reader's work, not the popover's - so the
  // next keystroke (or a Down) asks the same question again and the list comes back. The answer is dropped rather
  // than parked: the sequence moves on so a read already in flight cannot reopen what this closed, and
  // `clearSearch()` is what hides the count beside the box, so no stale number is left behind.
  function dismissSearch() {
    const pop = as$("as-search-pop");
    const open = Boolean(pop && !pop.hidden);
    if (!open && !searchOut && !searchHits.length) return;
    searchSeq += 1;
    clearSearch();
  }

  // The scope chip's two strings, and its paint: the chip is the only place the reader is told which corpus the
  // next read asks about, so its `aria-pressed` and its title are written here and nowhere else.
  const SCOPE_TITLES = {
    on: "searching your own input only - press for every field",
    off: "search your own input only - every turn the store kept, not just the page on screen",
  };
  // `mine` IS THE DEFAULT (reader, 2026-12-30: this reverses the default row 1602 shipped in 3.63.5). A search
  // usually asks about what the reader himself wrote, so the chip boots pressed and the reads boot at `input`; a
  // press widens it to every field. The choice is the READER'S and it PERSISTS: it is written to this browser the
  // moment it is pressed and read back when the page boots, across Ctrl+Q and across closing and reopening the
  // float. There is no open-reset any more - a scope a reader set is not a session's accident to undo.
  const SEARCH_SCOPE_KEY = "wtgui.searchScope";
  const SCOPE_DEFAULT = "input";
  function storedSearchScope() {
    try {
      const saved = String(globalThis.localStorage?.getItem(SEARCH_SCOPE_KEY) || "");
      return saved === "all" || saved === "input" ? saved : SCOPE_DEFAULT;
    } catch {
      /* private mode: the default, which is `mine` */
      return SCOPE_DEFAULT;
    }
  }
  function storeSearchScope(scope) {
    try {
      globalThis.localStorage?.setItem(SEARCH_SCOPE_KEY, scope === "all" ? "all" : "input");
    } catch {
      /* private mode: the choice holds for this page's life and no longer */
    }
  }
  function paintSearchScope() {
    const scope = as$("as-search-scope");
    if (!scope) return;
    const on = searchScope === "input";
    scope.setAttribute("aria-pressed", on ? "true" : "false");
    scope.title = on ? SCOPE_TITLES.on : SCOPE_TITLES.off;
  }

  // Ctrl+Q's half: the box takes the caret and SELECTS what it already holds, so the first character typed replaces
  // the last filter instead of appending to it. The scope is NOT touched: it is the reader's standing choice, read
  // from this browser at boot and kept until they press the chip.
  function focusSearch() {
    const input = as$("as-search-q");
    if (!input) return false;
    paintSearchScope();
    input.focus({ preventScroll: true });
    input.select();
    return true;
  }

  function wireSearch() {
    const input = as$("as-search-q");
    if (!input) return;
    // The input, the keys, the popover's own Escape, a result press, the place-on-resize/scroll and the mousedown
    // dismissal are all the shared module's (public/core/search-popover.js), mounted here with this bar's callbacks.
    // The scope chip is this bar's own control and stays below.
    const bar = searchBar();
    if (!bar) return;
    bar.wire();
    // The page paints the chip it booted with, from the state the reads use: the markup carries the served default
    // (`mine` pressed) and this puts the reader's own stored choice back over it, so the chip, the title and the
    // corpus the next read asks cannot disagree.
    searchScope = storedSearchScope();
    paintSearchScope();
    as$("as-search-scope")?.addEventListener("click", () => {
      searchScope = searchScope === "input" ? "all" : "input";
      storeSearchScope(searchScope);
      paintSearchScope();
      if (String(input.value || "").trim()) {
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = null;
        // A new SCOPE is a new question, so it is drawn at the anchored default even when the reader had moved the
        // list somewhere convenient for the old one.
        searchBar()?.resetPlacement();
        runSearch();
      }
    });
  }

  // ---- the Hot Agent search: the turns the READER wrote to worker agents, beside the turn search ---------------
  //
  // WHAT IT LISTS, and why the page does not filter. `/api/hot-agent/search` (routes/hot-agent-search.js over
  // lib/hot-agent/search.js) answers only the turns the reader wrote to worker agents, read from the panel's job
  // store: an assistant manager turn, an agent's own reply and a turn the assistant started on a worker's behalf are
  // excluded THERE, so this bar cannot draw a row the server refused. An empty box is a real read - the most recent N
  // turns - with N from public/core/hot-agent-list.js, the number the Settings > Board row writes.
  //
  // NEWEST FIRST is the server's order (startedAt, then the turn counter, then the id, so a tie is stable) and the
  // page does not re-sort: a Down walks down the clock, which is the direction a reader browses a store in. The row
  // names the AGENT (its label or its session title, the thread id when it has neither), the THREAD and the PROJECT
  // TREE it ran in; Enter lands on the turn's own card in the board.
  //
  // THE LIST IS THE SAME COMPONENT as the turn search beside it: public/core/search-popover.js supplies the popover,
  // the keys, the count's DOM, which row is current and the follow through public/core/search-scroll.js, so the row
  // the keyboard stands on stays inside the list's own scroller (the head and the footer do not scroll). The bar
  // supplies the hits, the readout wording and the row markup - nothing else.
  const HOT_AGENT_DEBOUNCE = 180;
  let hotHits = [];
  let hotOut = null;
  let hotAt = -1;
  let hotShownQuery = "";
  let hotSeq = 0;
  let hotTimer = null;
  let mountedHotBar = null;

  // The list's size, as this browser holds it: the module's read is the same default and clamp the server falls back
  // to (lib/hot-agent/search.js imports the identical file), so a Settings row and a request cannot disagree.
  function hotLimit() {
    const mod = globalThis.wtHotAgentList;
    if (mod && typeof mod.read === "function") return mod.read(window.localStorage);
    return 20;
  }

  function hotBar() {
    if (mountedHotBar) return mountedHotBar;
    const mod = globalThis.wtSearchPopover;
    const input = as$("ha-search-q");
    const pop = as$("ha-search-pop");
    if (!mod || typeof mod.mount !== "function" || !input || !pop) return null;
    mountedHotBar = mod.mount({
      input,
      pop,
      // The popover has a permanent head (the box) and a footer, so the LIST is the scroller the walk follows.
      scroller: as$("ha-search-list"),
      count: as$("ha-search-n"),
      // The opener BUTTON is the box this bar's popover hangs under: its input lives INSIDE the popover's head, so
      // the head is what has to land under the control the reader pressed. The popover opens at the button's left
      // edge and grows rightwards from there - it used to align right edges and grow leftwards, 296px off the button.
      anchor: as$("ha-search-open"),
      readout: hotReadout,
      current: () => hotAt,
      onStep: hotStep,
      onOpen: hotEnter,
      onEscape: hotEscape,
      onClose: hotEscape,
      onDismiss: hotDismiss,
      onType: () => hotArm(),
      onPick: (at) => openHotAt(at),
      // The assistant's popover opens under a box in the rail's title row; this one opens under a 90px button, so it
      // starts wider than the assistant's 250px floor and grows leftwards by the same rule.
      placeOptions: { minWidth: 330, widthCap: 420 },
    });
    return mountedHotBar;
  }

  // The one readout both the count header and the footer are drawn from. The assistant's wording is its own
  // (public/core/search-count.js); this bar's wording is its own too, while the walk's arithmetic stays shared: a
  // press goes through `wtSearchCount.step`, whose wrap is the same rule at both ends.
  function hotReadout() {
    const query = String(hotOut?.query || "");
    const total = hotHits.length;
    const matched = hotOut ? Number(hotOut.matched) || 0 : 0;
    const current = total ? Math.min(total, Math.max(1, hotAt + 1)) : 0;
    // A cap is a cap whichever question was asked: more turns answered than are on hand. The filter says so in the
    // footer's first clause, the empty box in its second - and both flag it, so the amber means one thing.
    const capped = matched > total;
    if (query) {
      return {
        query,
        hidden: false,
        current,
        total,
        matched,
        displayed: total,
        turns: total,
        capped,
        text: total ? `${current} of ${total}` : "0 of 0",
        foot: `${matched} ${matched === 1 ? "turn" : "turns"} matched, ${total} displayed, newest first`,
        title: `${matched} ${matched === 1 ? "turn" : "turns"} you wrote to worker agents match this filter - Up and Down step one turn per press, Enter opens its card`,
      };
    }
    // The empty box is not a filter: the list IS the newest N, so the count reads as a size and the footer says how
    // many the store holds when that is more.
    return {
      query: "",
      hidden: false,
      current,
      total,
      matched: Math.max(matched, total),
      displayed: total,
      turns: total,
      capped,
      // The count's TEXT: the size while the reader is standing on the first row, the position once a press has moved
      // them. A browsing list that counts nothing would leave the reader with no way back to "where am I", and the
      // size is the right answer exactly once - when the list opens.
      text: hotAt > 0 ? `${current} of ${total}` : `${total} ${total === 1 ? "turn" : "turns"}`,
      foot: total
        ? `${capped ? `${total} of ${matched} turns, ` : `${total} ${total === 1 ? "turn" : "turns"}, `}newest first, every tree`
        : "no turn you wrote to an agent is in the store yet",
      title: `the ${total} most recent turns you wrote to worker agents, newest first - type to filter, Up and Down step one turn, Enter opens its card`,
    };
  }

  // One turn: the agent (loud), the tree and the age, then the project and the thread on their own quiet line, then a
  // one-line window with the match marked. The three names the brief asks for are all on the row, and the tree's PATH
  // rides the tooltip rather than a fourth line.
  function hotRowHtml(hit, index) {
    const current = index === hotAt;
    const lead = hit.lead ? "..." : "";
    const tail = hit.tail ? "..." : "";
    const marked = hit.hit ? `<mark class="as-search-mark">${esc(hit.hit)}</mark>` : "";
    const tree = String(hit.tree || "");
    const meta = [tree, searchAge(hit.at)].filter(Boolean).join(" - ");
    const project = String(hit.project || "") && hit.project !== tree ? hit.project : "";
    // The thread is named unless the agent IS its thread id (a job with no session title), because printing the
    // same string on two lines of one row spends the row's height to say nothing twice.
    const named = String(hit.agent || "").trim();
    const thread = named && named === String(hit.thread || "").trim() ? "" : `thread ${hit.thread}${hit.turn ? ` - turn ${hit.turn}` : ""}`;
    const tip = `${hit.agent || hit.thread}${tree ? ` in ${tree}` : ""}${hit.treePath ? ` (${hit.treePath})` : ""} - press Enter to open this turn's card`;
    return (
      `<button type="button" class="as-search-row ha-search-row${current ? " is-current" : ""}" data-search-hit="${index}" data-thread="${esc(hit.thread)}" data-agent="${esc(hit.agent)}" data-tree="${esc(tree)}"${current ? ' aria-current="true"' : ""} title="${esc(tip)}">` +
      `<span class="as-search-where mono">${esc(hit.agent || hit.thread)}</span>` +
      `<span class="as-search-meta mono">${esc(meta)}</span>` +
      `<span class="ha-search-thread mono">${esc([project, thread].filter(Boolean).join(" - "))}</span>` +
      `<span class="as-search-snip">${lead}${esc(hit.before)}${marked}${esc(hit.after)}${tail}</span>` +
      `</button>`
    );
  }

  // The count in the popover's head and the footer under its list, both from `hotReadout()`.
  function paintHotReadout() {
    hotBar()?.paintCount();
    const foot = as$("ha-search-more");
    if (!foot) return;
    const c = hotReadout();
    foot.textContent = c.foot || "";
    foot.classList.toggle("is-capped", Boolean(c.capped));
  }

  function renderHotPop() {
    const bar = hotBar();
    if (!bar) return;
    const c = hotReadout();
    if (!hotHits.length) {
      const none = c.query ? "no turn you wrote to an agent matches this filter" : "no turn you wrote to an agent is in the store yet";
      bar.show(`<div class="ha-search-empty">${esc(none)}</div>`);
    } else {
      bar.show(hotHits.map((hit, i) => hotRowHtml(hit, i)).join(""));
    }
    paintHotReadout();
    bar.markCurrent();
  }

  function hotArm(delay = HOT_AGENT_DEBOUNCE) {
    if (hotTimer) clearTimeout(hotTimer);
    hotTimer = setTimeout(() => {
      hotTimer = null;
      void runHotSearch();
    }, delay);
  }

  // One read. `seq` is the same guard the turn search uses: a slow answer for `saff` must not land over a fast one for
  // `saffron`, and a read already in flight when the reader closes the list must not reopen it.
  async function runHotSearch() {
    const input = as$("ha-search-q");
    if (!input) return null;
    const q = String(input.value || "").trim();
    const seq = ++hotSeq;
    let out = null;
    try {
      const params = new URLSearchParams({ q, limit: String(hotLimit()) });
      const r = await apiFetch(`/api/hot-agent/search?${params.toString()}`, {}, { timeoutMs: 8000 });
      if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
      out = await r.json();
    } catch (err) {
      if (seq !== hotSeq) return null;
      hotHits = [];
      hotOut = null;
      hotAt = -1;
      hotShownQuery = q;
      hotBar()?.show(`<div class="ha-search-empty">search failed: ${esc(String(err?.message || err))}</div>`);
      paintHotReadout();
      return null;
    }
    if (seq !== hotSeq) return null;
    hotHits = Array.isArray(out.hits) ? out.hits : [];
    hotOut = out;
    hotShownQuery = String(out.query || q);
    hotAt = hotHits.length ? 0 : -1;
    renderHotPop();
    // A new answer is drawn from its first row: the list may still hold the scroll of the one it replaced, so put the
    // row the count is standing on back in view instead of leaving it above the fold.
    if (hotAt >= 0) hotBar()?.follow();
    return out;
  }

  // One press, one TURN: the walk steps the list the count divides, wrapping at both ends through the same
  // public/core/search-count.js `step` the turn search uses. A press that arrives while a new filter is still being
  // read answers THAT filter and lands on its first row.
  function hotStep(delta) {
    const q = String(as$("ha-search-q")?.value || "").trim();
    if (hotTimer || q !== hotShownQuery) {
      if (hotTimer) {
        clearTimeout(hotTimer);
        hotTimer = null;
      }
      void runHotSearch().then((out) => {
        if (!out || !hotHits.length) return;
        hotAt = 0;
        hotBar()?.markCurrent();
        hotBar()?.follow();
      });
      return;
    }
    if (!hotHits.length) return;
    const walk = globalThis.wtSearchCount?.step;
    const total = hotHits.length;
    hotAt = typeof walk === "function" ? walk(hotAt, delta, total) : (hotAt + delta + total) % total;
    paintHotReadout();
    hotBar()?.markCurrent();
    hotBar()?.follow();
  }

  function hotEnter() {
    const q = String(as$("ha-search-q")?.value || "").trim();
    if (hotTimer || (q && q !== hotShownQuery)) {
      if (hotTimer) {
        clearTimeout(hotTimer);
        hotTimer = null;
      }
      void runHotSearch().then((out) => {
        if (out && hotHits.length) openHotAt(0);
      });
      return;
    }
    if (hotHits.length) openHotAt(hotAt >= 0 ? hotAt : 0);
  }

  // Enter (or a click) on one turn: the board's own landing, then the turn itself ringed. This is HUMAN's board
  // path (public/app.js `humanShow`) step for step - the fold reveals the page the turn lives on, hotOpenPath opens
  // the project and the row, the card is unfolded, renderConversation draws it - because a second idea of "open this
  // turn" is exactly what drifts. `programmaticScroll` keeps the panel's scroll-follow from reading the landing as
  // the reader taking the page over, and the amber ring says WHICH TURN, where the card's own flash says which agent.
  function revealHotTurn(hit) {
    if (!hit) return false;
    const page = assistantStateHome();
    const conv = conversationsByThread(hit.thread);
    if (conv && globalThis.wtTurnFold?.reveal) {
      try {
        wtTurnFold.reveal(page, conv.thread, conv.turns, hit.id);
      } catch {
        /* the card falls back to the page it was on */
      }
    }
    // The ring goes into STATE before the card is drawn, so the renderer stamps it on the turn it belongs to and a
    // repaint (opening the row rebuilds the card) carries it rather than dropping a class put on the old element.
    const until = Date.now() + 2600;
    page.haHit = { thread: hit.thread, id: hit.id, until };
    clearTimeout(page.haHitTimer);
    page.haHitTimer = setTimeout(() => {
      page.haHit = { thread: null, id: null, until: 0 };
      for (const el of document.querySelectorAll(".turn.ha-hit")) el.classList.remove("ha-hit");
    }, 2600);
    const row = typeof hotRowFor === "function" ? hotRowFor(hit.thread) : null;
    if (row) hotOpenPath(row);
    // A thread no worktree claims lives in the Unattached agents card, and that card opens only on the reader's own
    // click (row 993). The press keeps it folded, points at it and flashes it green; the hit's turn stays inside the
    // folded card, so there is nothing on screen to ring and the landing is the card's own head.
    else if (typeof revealCard === "function") {
      revealCard("agents");
      if (page.collapsedFixed?.has?.("agents")) return true;
    }
    if (page.collapsedJobs?.has?.(hit.thread)) page.collapsedJobs.delete(hit.thread);
    renderConversation(hit.thread);
    let card = document.querySelector(`.job[data-thread="${CSS.escape(hit.thread)}"]`);
    if (!card && typeof renderJobs === "function") {
      // An unattached card that no render has placed yet: #jobs is the panel's own renderer for that set.
      renderJobs();
      card = document.querySelector(`.job[data-thread="${CSS.escape(hit.thread)}"]`);
    }
    if (!card) return false;
    const turn = card.querySelector(`[data-turn="${CSS.escape(hit.id)}"]`);
    flashHotCard(hit.thread);
    if (typeof programmaticScroll === "function") programmaticScroll();
    // INSTANT, like the board's own landing (`humanShow`): a smooth scroll is cancelled the moment the card is
    // re-rendered under it - and opening the row does re-render - which left the reader at the top of a page with
    // the turn a screenful away.
    //
    // AND AGAIN WHILE THE BOARD SETTLES. A repaint can move the card by a screenful (other cards fold, a project
    // closes, the poll re-sorts), so one scroll is a scroll to where the card WAS. This re-aims at whatever card is
    // there now, every 100ms, until three samples in a row have it still and inside the viewport - and stops at the
    // ring's own window regardless, so nothing outlives the ring and the page is never pulled from a reader who has
    // started scrolling it.
    // A reader who has started moving the page themselves owns it: the loop stops on their first wheel, touch or
    // navigation key rather than pulling the page back under them.
    let readerMoved = false;
    const handOver = () => {
      readerMoved = true;
    };
    const NAV = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);
    const onKey = (e) => {
      if (NAV.has(e.key)) readerMoved = true;
    };
    globalThis.addEventListener?.("wheel", handOver, { passive: true, once: true });
    globalThis.addEventListener?.("touchstart", handOver, { passive: true, once: true });
    globalThis.addEventListener?.("keydown", onKey, { passive: true });
    const stopWatching = () => {
      globalThis.removeEventListener?.("wheel", handOver);
      globalThis.removeEventListener?.("touchstart", handOver);
      globalThis.removeEventListener?.("keydown", onKey);
      if (globalThis.wtHotAim === aim) delete globalThis.wtHotAim;
    };
    // The card is looked up EVERY time: the board repaints on its poll, so the node found a moment ago is gone by
    // the next sample, and giving up on the first miss was the one way the landing could leave the reader at the top
    // of a page with the ringed turn a screenful away. A miss is not an answer - it is a reason to look again.
    const aim = () => {
      if (readerMoved || Date.now() >= until) {
        stopWatching();
        return true;
      }
      const live = document.querySelector(`.job[data-thread="${CSS.escape(hit.thread)}"]`);
      const node = live?.querySelector(`[data-turn="${CSS.escape(hit.id)}"]`) || live;
      if (node) {
        const r = node.getBoundingClientRect();
        const inside = r.top >= 0 && r.bottom <= (globalThis.innerHeight || 0);
        if (!inside) node.scrollIntoView({ block: "center" });
      }
      return false;
    };
    // Every render pass asks for a re-aim while the ring is live (render-jobs.js reaimHotHit), which is what makes a
    // repaint that moves the card a correction in the same frame instead of a jump the reader has to find.
    globalThis.wtHotAim = aim;
    if (!aim()) {
      const timer = setInterval(() => {
        if (aim()) clearInterval(timer);
      }, 100);
      // A hard stop of its own: a card that never settles must not leave an interval running behind the panel.
      setTimeout(() => {
        clearInterval(timer);
        stopWatching();
      }, 3000);
    }
    return true;
  }

  function openHotAt(at) {
    const hit = hotHits[Number(at)];
    if (!hit) return false;
    // Close before opening: the popover is over the board, and the card has to be visible when the ring lands on it.
    closeHotSearch();
    const opened = revealHotTurn(hit);
    // The box went with the popover, so the keyboard's place is the button that opened it - Escape and Enter both
    // leave the reader somewhere they can press again.
    as$("ha-search-open")?.focus({ preventScroll: true });
    if (!opened) showNote(`no card on the board for ${hit.agent || hit.thread}`);
    return opened;
  }

  // Close the list. `clear` empties the box (Escape), `focus` hands the keyboard back to the button; a dismissal
  // leaves the filter in place, like the turn search, so the next open asks the same question.
  function closeHotSearch({ clear = false, focus = false } = {}) {
    if (hotTimer) {
      clearTimeout(hotTimer);
      hotTimer = null;
    }
    // The sequence moves on: a read already in flight must not reopen what this closed.
    hotSeq += 1;
    hotBar()?.hide();
    as$("ha-search-open")?.setAttribute("aria-expanded", "false");
    if (clear) {
      const input = as$("ha-search-q");
      if (input) input.value = "";
    }
    hotHits = [];
    hotOut = null;
    hotAt = -1;
    hotShownQuery = "";
    paintHotReadout();
    if (focus) as$("ha-search-open")?.focus({ preventScroll: true });
  }

  function hotEscape() {
    // Escape closes the list, clears the filter and hands focus back to the button that opened it.
    closeHotSearch({ clear: true, focus: true });
  }

  function hotDismiss() {
    closeHotSearch();
  }

  // Ctrl+Shift+Q, and the header button - the hand-and-pen control in the floating header, beside Human - land here:
  // the panel opens if it was closed (the popover lives in its title row), the popover opens on the reader's last
  // filter (or the most recent N), the box takes the caret with its text selected so the first character typed
  // replaces it, and the store is read again - the empty box promises "the most recent", not "the most recent at page
  // load".
  function openHotSearch() {
    const panel = as$("assistant");
    const bar = hotBar();
    const input = as$("ha-search-q");
    if (!panel || !bar || !input) return false;
    if (panel.hidden) toggleAssistant(true);
    if (!bar.isOpen()) {
      bar.show(`<div class="ha-search-empty">reading the turns you wrote to agents...</div>`);
      paintHotReadout();
      as$("ha-search-open")?.setAttribute("aria-expanded", "true");
    }
    input.focus({ preventScroll: true });
    input.select();
    if (hotTimer) {
      clearTimeout(hotTimer);
      hotTimer = null;
    }
    void runHotSearch();
    return true;
  }

  function wireHotSearch() {
    const bar = hotBar();
    if (!bar) return;
    bar.wire();
    as$("ha-search-open")?.addEventListener("click", () => {
      if (bar.isOpen()) closeHotSearch({ focus: true });
      else openHotSearch();
    });
  }


  // app.js rebuilds the card on every job event and on every fold the reader makes, which drops the class that hands
  // the room to a console. Watch the pane's children instead of chasing every call site. An attribute-only repaint
  // cannot loop: only `class` is written, and childList is all that is observed.
  const slackObserver = typeof MutationObserver === "function" ? new MutationObserver(queueSlackPaint) : null;
  // One observer, one host each: a second assistant's chat pane is a second host, and the old `started` flag would
  // have observed whichever pane was on screen first and never the other.
  const slackWatched = typeof WeakSet === "function" ? new WeakSet() : null;
  function watchSlack() {
    const host = hostFor(activeSessionId(), "chat");
    if (!slackObserver || !host || (slackWatched && slackWatched.has(host))) return;
    if (slackWatched) slackWatched.add(host);
    slackObserver.observe(host, { childList: true, subtree: true });
    queueSlackPaint();
  }

  // A conversation shorter than the panel belongs at the panel's foot, not at its top with the composer
  // stranded below the fold: the panel opens on the turn the reader just sent, the way the board's maximized
  // card does. A reader who has scrolled up keeps their place — `chatPinned` follows their scroll, and only a
  // forced pin (opening the panel, maximizing, switching back to Chat) overrides it.
  let chatPinned = true;
  function pinChatToBottom(force = false) {
    const body = chatBody();
    if (!body) return;
    if (!force && !chatPinned) return;
    // The transcript's own record of where the reader is wins over the pane's flag. A corner gesture that has just
    // ended left this transcript short of its foot on purpose (public/core/console-grip.js end records it), and a pin here
    // scrolls the box back by the drag's travel - measured, a state poll landing under the hand cost 35.7px of corner
    // at the release, through the frame this schedules. Following resumes on the reader's own scroll to the foot.
    // A LATCHED pane (a submit, or the ↓ chip) is the reader asking for the foot, so it is not this refusal's case.
    if (!force && body._atBottom === false && !body._followLatch) return;
    // And a gesture that is STILL live owns the offset: no write now, and no frame scheduled for later either.
    if (typeof cardBodyHeld === "function" && cardBodyHeld(body)) return;
    const toFoot = () => {
      // The gesture may have started between the schedule and this frame: it still owns the offset then.
      if (typeof cardBodyHeld === "function" && cardBodyHeld(body)) return;
      // Through `setScroll` (public/board/console.js), so the box remembers where the panel put it: the card's own
      // pin (`stickCardBodySoon`) reads that record to tell the reader's scroll from the panel's, and a write it
      // cannot attribute is a write that can unpin a pane the reader never touched.
      setScroll(body, body.scrollHeight);
      body._atBottom = true;
    };
    toFoot();
    requestAnimationFrame(toFoot);
  }

  function toggleAssistant(open = !assistantStateHome().assistantOpen) {
    const page = assistantStateHome();
    page.assistantOpen = Boolean(open);
    writeFlag(OPEN_KEY, page.assistantOpen);
    const el = as$("assistant");
    const btn = as$("btn-assistant");
    if (el) el.hidden = !page.assistantOpen;
    if (btn) btn.classList.toggle("is-on", page.assistantOpen);
    if (page.assistantOpen) {
      applyFrame(true);
      // Opening the float is opening Settings from the reader's point of view: a pair armed before it closed is one
      // Enter away from clearing a conversation, so it starts at rest.
      hardRestartArmed.clear();
      // ...and the turn search's scope is NOT one of them: `mine` is the reader's standing choice, kept in this
      // browser and read back at boot, so opening the float shows the chip it was left with (paintSearchScope)
      // rather than resetting it behind the reader's back.
      paintSearchScope();
      renderAssistant();
      // The transcript's task ids are anchors only once the page can name their owner, and the owner comes from the
      // queues. Opening the float asks once (throttled and single-flight, see public/queue-cards.js): the chat is
      // already on screen, and the answer repaints it a moment later if it placed anything.
      void ensureTaskIndex();
      paintAssistantButton();
      pinChatToBottom(true);
    }
    else {
      // Closed, the rail takes no room: the row goes back to the board's own height.
      const shell = el?.parentElement;
      if (shell) shell.style.minHeight = "";
      // A list left open inside a closed rail is a button that still says it is expanded: close it rather than let the
      // panel's own state disagree with what is on screen.
      closeHotSearch();
    }
    // The board's row just gained or lost the rail's width: the room goes to the open turn's console, not to the
    // spacer above it.
    queueSlackPaint();
  }

  // Is the caret sitting in a field the reader is typing into? A shortcut that eats a letter out of a prompt box
  // is worse than no shortcut, so every text-ish host disqualifies a bare key: a contenteditable (or one of its
  // children) reports isContentEditable, and input/textarea/select are the three tags a caret can live in.
  function inTextField(node) {
    const el = node && node.nodeType === 1 ? node : null;
    if (!el) return false;
    if (el.isContentEditable) return true;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return true;
    const host = el.closest?.("input, textarea, select, [contenteditable]");
    return Boolean(host && (host.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(host.tagName)));
  }

  // Ctrl+B's host test, and a NARROWER question than inTextField's (queue row 1774). A chord is refused only where the
  // reader can be holding a DRAFT the chord would destroy: a textarea and a contenteditable, and no other host. Those
  // two can hold the only copy of words - a reply, a prompt, a brief - and opening the bug tracker over them can
  // destroy what nothing else remembers. A single-line input (text, search, number, password, url or email) and a
  // select hold a VALUE, which the page does not clear, so the chord is answered there; the reader overruled the older
  // rule that treated every field as writing.
  function inDraftHost(node) {
    const el = node && node.nodeType === 1 ? node : null;
    if (!el) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === "TEXTAREA") return true;
    const host = el.closest?.("textarea, [contenteditable]");
    return Boolean(host && (host.isContentEditable || host.tagName === "TEXTAREA"));
  }

  // ---- what arrives from the server ------------------------------------------------------------

  function applyAssistant(data) {
    if (!data || typeof data !== "object") return;
    // THE OWNER COLUMN CAN COME BACK OR GO ON THIS PAYLOAD. It is drawn from `state.assistant.assistants` and the
    // rows' owners (public/charts.js ownerMatters), and the board's header is built once per full paint: a roster that
    // changes under a settled board would otherwise repaint the rows with the extra cell and leave the header on the
    // old set (observed on a reload with a second assistant: 15 cells under 14 headers, and `fitColumns` refuses to
    // size a table whose header disagrees). One comparison here, and the board repaints whole when the answer moves.
    const ownerBefore = typeof ownerMatters === "function" ? ownerMatters() : false;
    assistantStateHome().assistant = data;
    // The Settings > General sweep block is painted from this payload (public/settings-window.js): one writer
    // for one block, and its painter skips while a number box inside it has focus, so a snapshot cannot take a
    // half-typed number with it.
    if (typeof paintGeneralSweep === "function") paintGeneralSweep();
    // The one-time move of the frame out of this payload and into the panel's own key. Before any paint, so the
    // reader never sees the rail flash where their window was.
    adoptDockFromSettings();
    if (data.thread) assistantStateHome().assistantThread = data.thread;
    // WHICH THREADS ARE THE FLOAT'S. The list is every assistant's CURRENT thread plus the threads a hard restart
    // left behind: those still hold that assistant's transcript, and app.js hides an assistant conversation from the
    // board by this list — a retired thread would otherwise be drawn as an agent's card the moment #1 moved off it.
    assistantStateHome().assistantThreads = [
      ...new Set(
        (Array.isArray(data.assistants) && data.assistants.length ? data.assistants : [{ threadId: data.thread }])
          .flatMap((a) => [a.threadId, ...(Array.isArray(a.previousThreads) ? a.previousThreads : [])])
          .filter(Boolean),
      ),
    ];
    paintAssistantButton();
    paintSpawnStrip();
    paintAggressive();
    // The card has to exist even while the float is closed: app.js's renderConversation finds it by thread
    // anywhere in the document, and that is what keeps a running turn current instead of frozen. Every session's
    // card, not only the one on screen — Assistant #2's turn can land while #1 is the tab the reader has open.
    syncSessionTabs();
    for (const rec of sessionRecords()) renderAssistantChat(rec.id);
    if (assistantStateHome().assistantOpen) renderAssistant();
    // The comparison above, acted on once per flip: the rows and their header are rebuilt together, which is what
    // keeps the owner column's return from leaving a 15-cell row under a 14-cell header.
    if (typeof ownerMatters === "function" && ownerMatters() !== ownerBefore && typeof renderAll === "function") renderAll();
    // A reload asked for a task (`#task=<assistant>/<id>`, written by openTaskRef): now that the roster is here, take
    // the reader to it through the same open path a press takes. A hash that names nobody is tried again on the next
    // snapshot, never spent on a guess.
    restoreTaskRef();
  }

  // The waiting spawn cards. `who` is the scope the caller speaks for: the float's header badge asks for the SELECTED
  // assistant's (the same scope its alert count uses), and the board's strip asks for every assistant's — a card
  // waiting for a click is never hidden behind a tab the reader does not have open.
  function spawnCards(who = selectedSessionId()) {
    return (assistantStateHome().assistant?.alerts || []).filter((a) => a.spawn && typeof a.spawn.prompt === "string" && inAlertScope(a, who));
  }
  function spawnAge(a) {
    return Date.now() - (Date.parse(a.at) || Date.now());
  }

  // ONE COUNT LIVES ON THIS BUTTON: the spawn badge, for cards waiting on a click, painted by `paintSpawnBadge`
  // (one writer for one element). The old alert count and its writer were removed on the reader's request: the
  // header no longer repeats the Alerts tab's number, and the button's only warning is the spawn badge's own
  // amber/red state. The function is kept as the button's one paint so the title and the `is-hot` mark still
  // follow the same list the badge does.
  function paintAssistantButton() {
    const btn = as$("btn-assistant");
    if (!btn) return;
    const cards = spawnCards();
    const m = cards.length;
    const oldest = cards.reduce((t, a) => Math.min(t, Date.parse(a.at) || Date.now()), Date.now());
    const late = m > 0 && Date.now() - oldest >= SPAWN_WATCH_MS;
    btn.classList.toggle("is-hot", late);
    btn.title = m
      ? `assistant - ${m} spawn card${m === 1 ? "" : "s"} waiting for a click, so nothing has started${late ? " (the oldest is past its window)" : ""} (A or Ctrl+Shift+A)`
      : "assistant - watches the agents on this board, notices loops and stalls, and drafts answers to a worker's questions (A or Ctrl+Shift+A)";
    paintSpawnBadge();
  }

  // The spawn badge: ONE element, one painter, two facts joined — how many cards are waiting (the page's own
  // list, so the badge and the strip can never disagree) and what the server's watchdog has found among them
  // (`spawnCards.unstarted`: a card past its deadline with no run behind it). The count is the number the
  // reader missed while four cards sat open; amber says the oldest has waited past the window, red says the
  // watchdog looked and found nothing behind one. Neither is folded into the alert count beside it: a card is
  // the reader's pending act, not a notice about the board.
  function paintSpawnBadge() {
    const el = as$("assistant-spawn-badge");
    if (!el) return;
    const all = assistantStateHome().assistant?.spawnCards || { open: 0, unstarted: 0 };
    // The server's numbers are the fallback while its state is the only thing that has arrived (a socket replay of
    // `state` before any tab repainted its list); the page's own list wins as soon as it has rows. Both are read at
    // the scope the float is showing — the selected assistant, or the whole board when its pane is widened to All —
    // so a panel-wide total cannot reappear on a narrowed badge.
    const scope = alertScopeOf();
    const s = scope === "all" ? all : all.byAssistant?.[scope] || { open: 0, unstarted: 0 };
    const stuck = Number(s.unstarted) || 0;
    const cards = spawnCards(scope);
    const m = cards.length || Number(s.open) || 0;
    const oldest = cards.reduce((t, a) => Math.min(t, Date.parse(a.at) || Date.now()), Date.now());
    const late = m > 0 && (cards.length ? Date.now() - oldest >= SPAWN_WATCH_MS : false);
    el.hidden = m === 0;
    el.textContent = m > 99 ? "99+" : `${m} spawn`;
    el.classList.toggle("is-late", late && !stuck);
    el.classList.toggle("is-stuck", stuck > 0);
    if (!m) {
      el.title = "";
      return;
    }
    const due = s.nextDueAt ? Math.max(0, s.nextDueAt - Date.now()) : 0;
    el.title =
      `${m} spawn card${m === 1 ? "" : "s"} waiting for your click — nothing has started` +
      (late ? ` · the oldest has waited ${waited(Date.now() - oldest)}` : "") +
      (stuck ? ` · ${stuck} never started and the watchdog has said so` : due ? ` · checked again in ${Math.ceil(due / 1000)}s` : "") +
      (s.autoStart ? " · auto-start is ON: a card with no run is started once when its check comes round" : "");
  }

  // ---- the spawn strip --------------------------------------------------------------------------
  //
  // A spawn card is a worker that has not started, and the board draws nothing for it: no job, no row, no
  // card. Four of them sat open for an evening (19:54, 19:57, 19:58, 20:00) behind the badge number, and the
  // reader concluded the agents had failed to spawn. This strip is the board's own answer — above every
  // project, one row per waiting card, the Start button on the row. It starts NOTHING by itself: every button
  // here is the same POST the float's own card makes.

  let spawnStripSig = "";

  function paintSpawnStrip() {
    const host = as$("spawn-strip");
    if (!host) return;
    // The board's strip is every assistant's: a waiting card is the reader's pending act wherever they are reading, and
    // a tab they do not have open is exactly where one would go missing again.
    const cards = spawnCards("all").sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
    if (!cards.length) {
      if (!host.hidden) {
        host.hidden = true;
        host.innerHTML = "";
      }
      spawnStripSig = "";
      return;
    }
    // Repaint only when the strip would look different. The board polls every few seconds, and a button
    // rebuilt under the reader's pointer is a press that lands on nothing (the panel's own rebuild rule).
    const sig = cards.map((a) => `${a.id}@${Math.floor(spawnAge(a) / 60_000)}`).join(",");
    if (sig === spawnStripSig) return;
    spawnStripSig = sig;
    const late = cards.filter((a) => spawnAge(a) >= SPAWN_WATCH_MS).length;
    host.hidden = false;
    host.innerHTML = `<div class="spawn-strip-head">
        <span class="spawn-strip-title">${cards.length} spawn card${cards.length === 1 ? "" : "s"} waiting</span>
        <span class="spawn-strip-note">${late ? `<b>${late} unclicked for over 2 minutes</b> · ` : ""}the assistant proposed ${cards.length === 1 ? "a worker" : "these workers"} — nothing runs until you press Start</span>
        <span class="spacer"></span>
        <button id="btn-spawn-review" type="button" title="open the assistant on its Alerts tab, where the spawn cards are drawn first">Review in Alerts</button>
      </div>
      <div class="spawn-strip-rows">${cards.map(spawnStripRow).join("")}</div>`;
  }

  function spawnStripRow(a) {
    const age = spawnAge(a);
    const late = age >= SPAWN_WATCH_MS;
    const prompt = String(a.spawn.prompt || "");
    return `<div class="spawn-strip-row${late ? " is-late" : ""}" data-spawn-row="${esc(a.id)}">
        <span class="spawn-strip-what">${esc(a.title || "spawn a worker")}</span>
        <span class="spawn-strip-prompt" title="${esc(prompt)}">“${esc(oneLine(prompt, 90))}”</span>
        <span class="spawn-strip-age">waiting ${esc(waited(age))}${late ? " · unclicked 2m+" : ""}</span>
        <button type="button" class="primary" data-spawn-start="${esc(a.id)}" title="cut the worktree (or use that tree) and start the worker — ${esc(oneLine(prompt, 160))}">${a.spawn.existing ? "Start worker there" : "Create worktree &amp; start"}</button>
        <button type="button" data-spawn-review="${esc(a.id)}" title="open this card in the assistant's Alerts tab">Open card</button>
      </div>`;
  }

  // Open the float on Alerts with one card (or the top of the list) in view. The pane is inside the float's
  // own scroller, so this is a scrollIntoView, not a page jump.
  function openAlertsAt(id = null) {
    // A card named from somewhere else in the panel — the HUMAN rotation, the approvals dock, a spawn row — has to be
    // ON the pane it lands on, so naming a card opens ITS OWNER's Alerts pane: the owner is a field on the record, and
    // a pane belonging to another assistant would hide exactly the row the reader asked for. Asking for the tab alone
    // lands on the assistant the float is already showing.
    const card = id ? (assistantStateHome().assistant?.alerts || []).find((a) => a.id === id) : null;
    const owner = card ? alertOwner(card) : selectedSessionId();
    const target = isAssistant(owner) ? owner : FIRST_ASSISTANT;
    setView({ assistant: target, subTab: "alerts" }, { render: false });
    toggleAssistant(true);
    if (id) paintSpawnStrip();
    requestAnimationFrame(() => {
      const pane = `#${paneIdFor(target, "alerts")}`;
      const sel = id ? `${pane} [data-alert="${CSS.escape(id)}"]` : pane;
      const el = document.querySelector(sel);
      if (!el) return;
      el.scrollIntoView({ block: "nearest" });
      if (!id) return;
      el.classList.add("is-flash");
      setTimeout(() => el.classList.remove("is-flash"), 1600);
    });
  }

  // The one act a spawn card has, from either surface: the strip's row or the float's card. Never called by a
  // timer — `data-spawn-start` exists because the reader pressed it.
  async function startSpawnCard(id, button = null) {
    if (!id) return;
    const was = button?.textContent;
    if (button) {
      button.disabled = true;
      button.textContent = "cutting the worktree…";
    }
    try {
      const d = await asPost("/api/assistant/spawn", { id }, { timeoutMs: 150_000 });
      showNote(`worker started · ${d.job?.thread || d.job?.id || ""}`);
      if (d.assistant) applyAssistant(d.assistant);
      renderAssistantAlerts(true);
      renderAssistant();
    } catch (err) {
      // The error belongs where the reader is looking, on both surfaces, and the strip keeps its row so the
      // card can be retried (a refusal names what is wrong with the tree or the gateway).
      const slot = document.querySelector(`[data-as-err="${CSS.escape(id)}"]`);
      if (slot) slot.textContent = err.message;
      const row = document.querySelector(`[data-spawn-row="${CSS.escape(id)}"]`);
      if (row) {
        let line = row.querySelector(".spawn-strip-err");
        if (!line) {
          line = document.createElement("span");
          line.className = "spawn-strip-err as-err";
          row.appendChild(line);
        }
        line.textContent = err.message;
      }
      if (button) button.textContent = was;
    } finally {
      if (button) button.disabled = false;
      paintSpawnStrip();
      paintAssistantButton();
    }
  }

  // The aggressive switch, at the top of an assistant's Settings sub-pane. The SERVER owns the record of what the
  // mode changed — this only paints what the server says and asks it to change. The pill reads on/off so the state
  // is legible without colour alone, and the title carries the plain description of the cost.
  function paintAggressive() {
    const btn = as$("btn-aggressive");
    const pill = as$("aggressive-state");
    if (!btn || !pill) return;
    const agg = assistantStateHome().assistant?.aggressive || {};
    const on = Boolean(agg.on);
    const saved = agg.restore;
    btn.classList.toggle("is-on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    pill.textContent = on ? "on" : "off";
    btn.title = on
      ? `aggressive assistant is ON — more tokens: it wakes on everything, monitors and checks every live card, and keeps pushing until the fleet is waiting on something outside. ${saved ? `${saved.present} of your settings are saved and ${saved.absent} absent key${saved.absent === 1 ? "" : "s"} will be removed again` : "your settings are saved"} — click to switch it off (Alt+Shift+A)`
      : "aggressive assistant — spends more tokens: the assistant wakes on everything, monitors and checks every live card, and keeps pushing until the fleet is waiting on something outside. Your own settings are saved while it is on and put back exactly when you switch it off (Alt+Shift+A)";
  }

  // ONE control for ONE mode, moved to the top of whichever assistant's Settings sub-pane is on screen. A copy per
  // pane would be several controls (and several elements under one id) for one state; the same node keeps the
  // reader's place and its listener across a repaint. It is created on the first pane that needs it, and
  // renderAssistantSettings() re-inserts it after that pane's markup has been rebuilt.
  let aggressiveBlockEl = null;
  function aggressiveBlock() {
    if (aggressiveBlockEl) return aggressiveBlockEl;
    const wrap = document.createElement("div");
    wrap.className = "as-group as-aggressive";
    wrap.id = "as-aggressive";
    wrap.innerHTML = `
      <div class="as-line">
        <button type="button" id="btn-aggressive" class="btn-aggressive" aria-pressed="false">⚡ Aggressive<span id="aggressive-state">off</span></button>
        <span class="as-hint">Alt+Shift+A</span>
      </div>
      <div class="as-help">The aggressive profile: the assistant wakes on everything, checks every live card and keeps
      pushing until the fleet is waiting on something outside. While it is on it holds the waking, monitoring and acting
      settings; switching it off puts your own values back exactly.</div>`;
    wrap.querySelector("#btn-aggressive").addEventListener("click", () => setAggressiveMode(!assistantStateHome().assistant?.aggressive?.on));
    aggressiveBlockEl = wrap;
    return wrap;
  }

  // Say something briefly beside the aggressive switch without opening a panel: a no-op press (on twice, or off
  // when it was never on) has to be acknowledged, or the switch reads as broken. The note is a fixed toast, so the
  // pane's own repaint after the press cannot wipe it.
  let aggressiveMsgTimer = null;
  function aggressiveNote(text) {
    const el = as$("aggressive-msg");
    if (!el) return;
    el.textContent = text || "";
    el.hidden = !text;
    if (aggressiveMsgTimer) clearTimeout(aggressiveMsgTimer);
    aggressiveMsgTimer = text
      ? setTimeout(() => {
          el.hidden = true;
          el.textContent = "";
        }, 6000)
      : null;
  }

  // One press, one round trip. `asPost` applies the assistant state the answer carries, which repaints this
  // button and the settings tab; the extra paint here is for the first frame before that lands.
  async function setAggressiveMode(on) {
    const btn = as$("btn-aggressive");
    if (btn) btn.disabled = true;
    try {
      const d = await asPost("/api/assistant/aggressive", { on: Boolean(on) });
      if (d && d.changed === false) aggressiveNote(d.reason || "no change");
      else aggressiveNote(on ? "aggressive mode on — your settings are saved" : "aggressive mode off — your settings are back");
      paintAggressive();
      // The switch lives in the pane that is on screen, so repaint THAT one — not Assistant #1's hidden pane.
      renderAssistantSettings(activeSessionId(), true);
    } catch (err) {
      aggressiveNote(err.message);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // A sentry that has stopped is the one failure the panel would otherwise show as "nothing wrong": the
  // header says so, and Settings repeats it with the numbers. The server's watchdog is what repairs it.
  function sentryState(h) {
    if (!h) return null;
    if (!h.timerAlive) return "stopped";
    const every = (h.everySeconds || 5) * 1000;
    if (h.lastTickAt && Date.now() - h.lastTickAt > every * 3) return "stale";
    return null;
  }

  function renderAssistant() {
    // THE FLOAT'S HEAD IS A ROW ABOVE THE CONSOLE. A state poll that lands under the hand can add a status chip
    // ("sentry stale") or a tab, the head's chip strip wraps, and the whole pane - the console's top edge and the corner
    // the hand is on - moves down by the line. Measured on the live pane: 24.29px of bar over a 140px console at
    // 1600x1080, the corner 24.3px off the pointer for every step after the poll (tools/verify-console-corner-drag.mjs,
    // interrupt-poll). The card's own paints already wait for the release; this is the rest of the head. The release
    // draws it once, through deferHeadPaint.
    if (globalThis.outGripLive?.()) {
      deferHeadPaint();
      return;
    }
    const a = assistantStateHome().assistant;
    // Which frame the PANE is drawn in is the panel's setting, and this is the one painter every path already calls:
    // a save, a settings event from another tab and the first snapshot all land here, so it re-frames without a
    // reload. The tab decides whose content is inside the pane, never its shape.
    applyFrame();
    const mode = a?.settings?.autonomy || "draft";
    const modeEl = as$("as-mode");
    if (modeEl) {
      modeEl.textContent = mode === "draft" ? "draft-only" : mode === "auto-safe" ? "auto-safe" : "auto";
      modeEl.className = `as-mode mono${mode === "auto" ? " is-auto" : mode === "auto-safe" ? " is-safe" : ""}`;
    }
    // The bar names the assistant the float is showing, from the same record the tab label is painted from — the two
    // surfaces read one fact, so a rename lands in both on the same repaint.
    const nameEl = as$("as-name");
    if (nameEl) {
      const shown = sessionById(selectedSessionId());
      const label = shown?.name || "Assistant";
      if (nameEl.textContent !== label) nameEl.textContent = label;
      // The row gives the name ONE line, so a name wider than the row ellipsizes. The title carries the whole name
      // first, then what the field is — otherwise the tail of a long name is nowhere on screen.
      const hint = `${label} — the assistant this float is showing, named from its own record`;
      if (nameEl.title !== hint) nameEl.title = hint;
    }
    // The sub-tab's count is the alert count LESS the spawn cards: the spawn cards have their own strip and badge,
    // and a number that silently included them is how a card nobody started stayed invisible. Both counts are the
    // SELECTED assistant's — the session on screen, or the one the reader was last on while Role or Watchdog is
    // showing — and the All toggle inside its pane widens them with it, so every number beside the chips agrees.
    const sel = selectedSessionId();
    const { notices: openAlerts, cards: spawnOpen } = alertCounts(a?.alerts || [], sel);
    const liveWatches = (a?.watches || []).filter((w) => w.state !== "done" && (w.assistantId || FIRST_ASSISTANT) === sel).length;
    if (as$("as-alert-n")) as$("as-alert-n").textContent = String(openAlerts);
    // The Alerts tab carries the same split the header does: how many of the open alerts are spawn cards.
    if (as$("as-spawn-n")) {
      as$("as-spawn-n").textContent = spawnOpen ? `${spawnOpen} spawn` : "0";
      as$("as-spawn-n").hidden = spawnOpen === 0;
      as$("as-spawn-n").title = spawnOpen
        ? `${spawnOpen} spawn card${spawnOpen === 1 ? "" : "s"} waiting for a click — nothing has started`
        : "";
    }
    if (as$("as-watch-n")) as$("as-watch-n").textContent = String(liveWatches);
    if (as$("as-chips")) {
      as$("as-chips").innerHTML = [
        a?.running ? `<span class="chip warn" title="its own turn is running">thinking</span>` : "",
        a && a.enabled === false ? `<span class="chip" title="the sentry is off — no rule is being evaluated">off</span>` : "",
        a?.aggressive?.on
          ? `<span class="chip warn" title="aggressive mode is on — the assistant wakes on everything, checks every live card and keeps pushing until the fleet is waiting on something outside. Switch it off in its Settings tab (Alt+Shift+A)">⚡ aggressive</span>`
          : "",
        sentryState(a?.health) ? `<span class="chip warn" title="the sentry's clock is not running or has not ticked — the server watchdog restarts it, and this goes green again">sentry ${sentryState(a?.health)}</span>` : "",
        a ? `<span class="chip" title="sweep wakes in the last hour — the budgeted class (a polled condition like quiet or loop). An event — a settle, an exit, a question, a watch finishing — is never refused">${a.sweeps?.lastHour ?? 0}/${a.sweeps?.limit ?? 0} sweeps</span>` : "",
      ].join("");
    }
    paintAssistantTabs();
    renderAssistantChat(activeSessionId());
    // A session's own row decides what is showing inside it: the thread (pinned to its foot, where the composer is —
    // the turns only scroll while the reader scrolls them), the rules it follows, the work it carries, or one of the
    // four lists that are its own. Every one of them is painted INTO that session's pane (through paneIdFor), so #2's
    // Alerts is #2's list and never a panel-wide one. Role and Watchdog are the panel's and stay above this.
    const view = assistantStateHome().assistantView;
    if (isAssistant(view.assistant)) {
      if (view.subTab === "settings") renderAssistantSettings(view.assistant);
      else if (view.subTab === "queue") renderAssistantQueue(view.assistant);
      else if (view.subTab === "worktrees") renderAssistantWorktrees(view.assistant);
      else if (view.subTab === "alerts") renderAssistantAlerts(false, view.assistant);
      else if (view.subTab === "watches") renderAssistantWatches(false, view.assistant);
      else if (view.subTab === "messages") renderAssistantMessages(view.assistant);
      else if (view.subTab === "pad") renderAssistantPad(false, view.assistant);
      else pinChatToBottom();
    } else if (view.assistant === "role") renderAssistantRole();
    else if (view.assistant === "initiatives") renderAssistantInitiatives();
    else if (view.assistant === "watchdog") renderWatchdog();
    else if (view.assistant === "bridge") renderBridge();
    else if (view.assistant === "links") renderLinks();
  }

  // ---- chat: the assistant as one of the agents -------------------------------------------------

  // The intro box's ids: #1 keeps the ones the page and its harnesses have always used, a second assistant gets its
  // own suffix so two intro boxes can never answer for each other.
  const firstBoxId = (id) => (id === FIRST_ASSISTANT ? "as-first-text" : `as-first-text-${String(id).replace(/^assistant-/, "")}`);
  const firstBtnId = (id) => (id === FIRST_ASSISTANT ? "btn-as-first" : `btn-as-first-${String(id).replace(/^assistant-/, "")}`);

  function assistantIntroHtml(id = FIRST_ASSISTANT) {
    const off = assistantStateHome().assistant?.enabled === false;
    const rec = sessionById(id);
    const role = rec?.roleName ? ` It runs the <b>${esc(rec.roleName)}</b> role.` : "";
    // A role with a standing wake says so here: the interval is part of the job, not a hidden setting, and this is
    // the first thing the assistant's own tab shows. 0 is "no cadence" and says nothing.
    const cadence = Number(rec?.wakeEveryMinutes) > 0 ? ` It wakes every <b>${Number(rec.wakeEveryMinutes)} minutes</b>.` : "";
    const director = rec?.roleId === "assistant-director";
    return `<div class="as-intro">
      <p><b>✧ ${esc(rec?.name || "Assistant")}</b> reads this board and nothing else: the agents' cards, the approvals and its own
      notes. It has no terminal of its own.${role}${cadence}</p>
      ${director
        ? `<ul>
        <li>“Who is stuck?” — every assistant's queue, with a dead run, a stale park and startable work marked.</li>
        <li>It files a row into another assistant's queue, or messages that assistant, and says which one it chose and why.</li>
        <li>It never starts a worker: that is the owning assistant's job, and this one only routes.</li>
      </ul>`
        : `<ul>
        <li>“What is going on?” — a digest of the live agents.</li>
        <li>“Keep an eye on the deploy one, and tell me if it stalls.”</li>
        <li>“Create a worktree for the docs and have an agent write them.” — it proposes the worker, and you
        confirm with one click.</li>
        <li>It answers a worker only when your standing rules cover the question; otherwise it drafts and waits
        for your click.</li>
      </ul>`}
      ${off ? `<p class="as-hint">It is switched off in Settings — turn it on there to start.</p>` : ""}
      <div class="as-first">
        <!-- A chipbox like every other prompt box (board/paste-chips.js): a long paste collapses in place
             here too. No data-single, so a multi-line paste keeps its lines; the placeholder is data-ph,
             because :empty draws it and a div takes no placeholder attribute. -->
        <div id="${firstBoxId(id)}" class="chipbox" contenteditable="true" role="textbox" aria-multiline="true" data-chipbox="as-first-${esc(id)}" spellcheck="false" data-ph="Ask it something, or tell it what to watch…"${off ? ' data-off="1"' : ""}></div>
        <div class="as-first-actions">
          <button id="${firstBtnId(id)}" type="button" class="primary" data-as-send="${esc(id)}"${off ? " disabled" : ""}>Send to ${esc(rec?.name || "the assistant")}</button>
          <span class="as-hint">its own Hermes thread${rec?.threadId ? ` (${esc(rec.threadId)})` : ""} · it knows the board, not your repository</span>
        </div>
      </div>
    </div>`;
  }

  // How tall the pane's own foot is. The composer is `position: sticky; bottom: 0` inside the card body, so it occupies
  // the bottom of the scrollport the reader is looking at, and anything that has to sit just above it has to know that
  // height. It is written as a custom property on the body (one number, read by the ↓ chip's `bottom: calc()` in
  // public/style.css) and re-written only when the composer changes size - a ResizeObserver, not a read per line, so
  // the per-append path pays nothing for it.
  let footObserver = null;
  function watchPaneFoot(host) {
    if (typeof ResizeObserver !== "function") return;
    const reply = host?.querySelector(':scope > .job > .job-body > .reply');
    const body = reply?.parentElement;
    if (!reply || !body) return;
    const write = () => body.style.setProperty("--reply-h", `${reply.offsetHeight || 0}px`);
    write();
    if (!footObserver) {
      footObserver = new ResizeObserver((entries) => {
        for (const e of entries) {
          const box = e.target?.parentElement;
          if (box) box.style.setProperty("--reply-h", `${e.target.offsetHeight || 0}px`);
          // A composer that grew takes the pane's foot with it. A latched conversation follows it here, before the
          // next line lands under the fold; an untouched pane pays the boolean.
          if (box && box._followLatch) followTailEvent(box, "grow");
        }
      });
    }
    // Whichever composer is on screen is the only one this pane has: observing the fresh one is the whole update.
    footObserver.disconnect();
    footObserver.observe(reply);
  }

  function renderAssistantChat(id = activeSessionId()) {
    const host = hostFor(id, "chat");
    if (!host) return;
    const rec = sessionById(id);
    // THE THREAD THIS CARD DRAWS. Its own current thread, unless a live search has pointed the card at the thread the
    // turn it stepped to lives on (`searchCardThread`) - normally the same one, and a thread a hard restart left
    // behind in the one case it is not. The pin lives exactly as long as the search: clearSearch forgets it.
    const pinned = searchCardThread && searchCardThread.assistant === id ? searchCardThread.thread : "";
    const thread = pinned || rec?.threadId || (id === FIRST_ASSISTANT ? assistantStateHome().assistantThread : null);
    // A different session (or a different tree's chat) on screen clears the follow latch: it belongs to the session
    // it was armed in (board/conversation.js). Only the pane actually on screen can switch it - a repaint of another
    // assistant's card is handed here too, and that is not the reader leaving.
    if (id === activeSessionId()) followTailShow(thread);
    const conv = conversations().find((c) => c.thread === thread);
    if (!conv) {
      if (host.dataset.mode !== "intro") {
        host.dataset.mode = "intro";
        host.innerHTML = assistantIntroHtml(id);
        // A pasted block the reader was writing here before a reload comes back as a chip, with its text.
        restorePersistedBox(as$(firstBoxId(id)));
      }
      return;
    }
    // A live edit in the intro box survives until the first turn exists; after that the card owns the box.
    host.dataset.mode = "card";
    // A transcript on screen is a transcript that may carry task ids: ask for the attribution if the page has not got
    // it (one read per 20 s, shared with every other caller).
    void ensureTaskIndex();
    const sig = conversationSignature(conv);
    // The task index is the second half of the card's key: an id that was plain when this card was drawn becomes an
    // anchor the moment the page can name its owner (see public/queue-cards.js), and the card has to draw again for
    // that - the anchor is built while the console renders, never by a pass over the drawn DOM.
    const rev = taskIndexRev();
    const card = host.querySelector(`.job[data-thread="${CSS.escape(conv.thread)}"]`);
    if (card && card.dataset.sig === sig && card.dataset.taskrev === rev) {
      // The card's head is above the console, and repainting it in place moves the top edge a corner drag froze
      // (measured: 24.3px of corner lost to a poll landing under the hand). The release draws it.
      if (globalThis.outGripHoldsCard?.(host)) {
        globalThis.outGripDefer?.(() => renderAssistantChat(id));
        return;
      }
      paintCardMeta(card, conv);
      return;
    }
    // A REBUILD HERE REPLACES THE NODE THE READER IS HOLDING. `host.innerHTML = conversationHtml(conv)` below builds a
    // new card, and a new console with it: a corner gesture that was live is left holding a node that is gone - a dead
    // grip, and (because the gesture record outlives it) every board rebuild deferring to a gesture nobody can end. The
    // board's own rebuild asks this question before it replaces a card (public/render-jobs.js renderConversation,
    // `outGripHoldsCard`); this path did not, and a repaint landing with the hand down cost the whole drag (measured:
    // 36px written, the card rebuilt, the new box back on its stored height, the corner 36px off the hand). The
    // release runs the paint this refused to.
    if (globalThis.outGripHoldsCard?.(host)) {
      globalThis.outGripDefer?.(() => renderAssistantChat(id));
      return;
    }
    const prevScrolls = captureScrolls(host);
    const held = captureCardSelection();
    const typing = captureTyping(host);
    // The card body is the float's only scroller, and captureScrolls only knows the consoles: keep its
    // position too, or a repaint mid-read drops the transcript back to its first turn.
    const prevTop = chatBody()?.scrollTop ?? 0;
    // WHETHER THE REBUILT CARD FOLLOWS, read from the transcript's own record rather than the pane's flag alone: a
    // corner gesture that just ended recorded `_atBottom = false` on the body it resized (the drag left the transcript
    // short of its foot), and a rebuild that pins to the foot anyway scrolls the box back by the drag's travel - the
    // release wrote nothing, and the repaint undid it. A repaint whose deferred flush lands right after a drag is
    // exactly that case.
    const wasPinned = (chatPinned && chatBody()?._atBottom !== false) || followTailOn(conv.thread);
    const pageY = window.scrollY;
    // THE DRAW CARRIES WHAT IT DID NOT CHANGE. A turn whose generated markup comes back byte for byte keeps its node -
    // the same rule the board's card rebuild follows (board/conversation.js renderConversation), and the reason this
    // path was the one still drawing every console again: five open turns cost a 32.2 ms frame, and the largest part
    // of it was placing consoles nobody had touched. The new card goes in as one node, and the turns that did not
    // change are moved into it before the swap, so nothing is painted in between.
    const holder = document.createElement("div");
    holder.innerHTML = conversationHtml(conv);
    const fresh = holder.firstElementChild;
    // A turn the rebuild drew identically keeps its NODE (board/conversation.js carryUnchangedTurns, keyed on the hash
    // of the markup the row was generated as): the console inside it keeps its offset, its height and its scroll
    // record, and the frame pays layout for the turn that actually changed. The consoles that were carried are not
    // measured again either (board/job-line.js restoreScrolls skips a node it has seen before).
    if (fresh && card) carryUnchangedTurns(card, fresh);
    host.replaceChildren(...holder.childNodes);
    if (fresh) {
      fresh.dataset.sig = sig;
      fresh.dataset.taskrev = rev;
    }
    // The rebuilt card's body is a fresh node: carry the follow latch onto it, or a pane the reader armed with a
    // submit stops following at the first repaint (board/conversation.js).
    const freshBody = chatBody();
    if (freshBody) freshBody._followLatch = followTailOn(conv.thread);
    // The float's card is rebuilt here too, so its folded thought rows are fitted before any height is read (the
    // restores below put the reader's place back from heights that a late fold would change).
    fitThinkRows(host);
    restoreScrolls(host, prevScrolls);
    applyStoredScrolls(host);
    restoreReplyDraft(conv.thread);
    restoreTyping(host, typing);
    restoreCardSelection(held);
    settleScrolls(host);
    watchPaneFoot(host);
    if (wasPinned) pinChatToBottom(true);
    else {
      const body = chatBody();
      if (body) {
        // The same two records `pinChatToBottom` keeps, written the other way round: where the panel put the box, and
        // that this body is NOT following. Without the second, a fresh node answers "following" and the next streamed
        // line drags a reader who is reading the middle of the transcript back down to the foot. The band is 0: the
        // panel placed the box at an offset the pin branch above already decided is not the foot (a reader on the foot
        // took that branch), and a corner gesture's release is recorded the same way (public/core/console-grip.js end). The
        // 8 px band would mark a drag's own last few px as following, and the settle pass would scroll them away.
        setScroll(body, prevTop);
        noteCardBodyScroll(body, 0);
      }
    }
    // The panel is fixed, so a rebuild can never move the page — but a focus() inside it can, and this keeps
    // that promise local instead of relying on every callee remembering preventScroll.
    if (window.scrollY !== pageY) window.scrollTo({ top: pageY });
    // A fresh card has none of the classes the last one carried: hand the room to the open turn again, and start
    // watching for the repaints that come from the board rather than from here.
    watchSlack();
    queueSlackPaint();
    // A repaint builds a fresh card, so the search's current-match ring went with the old one. While a filter is
    // live that ring is the reader's place in the transcript, so it is put back on the same item here - and only
    // painted, never scrolled: a streamed line must not drag a reader who is standing somewhere else.
    if (searchHits.length) paintSearchCurrent();
  }

  // ---- alerts ---------------------------------------------------------------------------------
  //
  // WHOSE alerts a pane shows. Each assistant's Alerts pane opens on ITS OWN list, and "All" is a toggle INSIDE the
  // pane: one press widens it to the whole board and the next puts its own list back. The widened choice is kept per
  // SESSION (`alertAll`), so #1 left on All does not widen #2's pane, #2's count or the header badge. The owner is a
  // field on the record: `fired()` stamps it at fire time, #1's included, and a legacy alert with no stamp is
  // resolved from its thread by the server (`alertOwnerOf`, lib/assistant.js). This side reads one field and never
  // guesses.
  const alertAll = new Set(); // the sessions whose alerts pane is widened to the whole board
  const alertOwner = (a) => String(a?.assistantId || "").trim() || FIRST_ASSISTANT;
  // The assistant a count on the float speaks for: the session on screen, or the one the reader was last on while a
  // panel-wide pane (Role, Watchdog) is showing.
  const selectedSessionId = () => frameSessionId();
  const alertScopeOf = (who = selectedSessionId()) => (alertAll.has(who) ? "all" : who);
  function inAlertScope(a, who = selectedSessionId()) {
    return who === "all" || alertAll.has(who) || alertOwner(a) === who;
  }
  function alertsInScope(list, who = selectedSessionId()) {
    return (Array.isArray(list) ? list : []).filter((a) => inAlertScope(a, who));
  }
  // The two numbers every Alerts surface shows — the sub-tab's count and its spawn badge, and the header button's own
  // badge — read from ONE scope here, so a number beside the chips cannot disagree with the list under them.
  function alertCounts(list = assistantStateHome().assistant?.alerts, who = selectedSessionId()) {
    const scoped = alertsInScope(list, who);
    return {
      notices: scoped.filter((a) => !a.spawn).length,
      cards: scoped.filter((a) => a.spawn && typeof a.spawn.prompt === "string").length,
    };
  }

  function assistantThreadName(thread) {
    const conv = conversations().find((c) => c.thread === thread);
    return conv?.latest?.label || conv?.latest?.title || thread;
  }

  // "Open agent" has to open every accordion between the reader and the card: a card owned by a worktree
  // exists in the DOM only while its project and its row are open, and jumpToAgent alone lands on
  // #jobs — the wrong place — when it is not. Same path the row's own ⧉ badge takes.
  function openAgentThread(thread) {
    if (!thread) return;
    const page = assistantStateHome();
    // "Open agent" on an assistant's own message lands on THAT assistant's Chat: with two of them, comparing the
    // thread against #1's alone would open the wrong tab.
    const session = sessionRecords().find((s) => s.threadId === thread);
    if (session) {
      setView({ assistant: session.id, subTab: SUBTABS[0] });
      return;
    }
    const conv = conversations().find((c) => c.thread === thread);
    const owner = conv?.latest?.ownerPath || conv?.first?.ownerPath || null;
    const want = normPath(owner || "").toLowerCase();
    const row = want ? [...page.rows.values()].find((r) => normPath(r.path).toLowerCase() === want) : null;
    if (row) {
      const project = page.projects.get(row.project);
      const root = project ? rootOf(project) : null;
      if (root && page.collapsedRoots.has(root)) toggleRoot(root);
      if (!page.expandedProjects.has(row.project)) toggleProject(row.project);
      const key = keyOf(row.project, row.path);
      if (!page.expanded.has(key)) document.querySelector(`tr.row[data-key="${CSS.escape(key)}"]`)?.click();
    } else {
      // Unattached: the Agents section is its home, and that card opens only on the reader's own click (row 993).
      // jumpToAgent below keeps it folded, points at it and flashes it green; nothing here may unfold it.
    }
    jumpToAgent(thread);
  }

  // The HUMAN rotation's way into an assistant's own card. An assistant's turn is not on the board: its card lives
  // in this float, one session tab and one Chat pane per assistant, so the path is open the float and put THAT
  // assistant's Chat on screen. The turn's own unfolded/paged state is written through wtTurnFold
  // (public/core/turn-fold.js) — this file never touches `state.turnOpen` / `state.turnPage` itself, and the repaint
  // this triggers is the one that draws the turn the question lives on. False means there is no session record for
  // the thread (nothing to put on screen), and the rotation steps on instead of flashing a hidden box.
  function showAssistantThread(thread) {
    const rec = sessionRecords().find((s) => s.threadId === thread);
    if (!rec) return false;
    if (!assistantStateHome().assistantOpen) toggleAssistant(true);
    setView({ assistant: rec.id, subTab: SUBTABS[0] });
    return Boolean(hostFor(rec.id, "chat"));
  }

  // A task id in the transcript and the chart's owner chip are one intent from two places - put the reader in THAT
  // assistant's pane - so the two share this opener. It is the same path `showAssistantThread` takes: open the float
  // if it is closed, then write the view; the paint follows the view.
  function showAssistantPane(assistantId, subTab) {
    const own = String(assistantId || "").trim();
    if (!own || !isAssistant(own)) return false;
    if (!assistantStateHome().assistantOpen) toggleAssistant(true);
    setView({ assistant: own, subTab: SUBTABS.includes(subTab) ? subTab : SUBTABS[0] });
    return true;
  }

  // A task id written as `#405` in the assistant's own prose. The anchor is built while the console renders
  // (public/core/console-markdown.js); this is the one press it makes: that assistant's Queue on screen, and the row
  // carrying the id centred in the pane with the chart's green pulse on it. The row may be outside the window the
  // pane draws, or in a queue this tab has never read - queueOpenTask widens the window or makes ONE read and
  // retries, and says so on the pane when the id is really not there. Nothing is sent.
  //
  // THE ADDRESS IS WRITTEN ON THE PRESS (row 291, ask 2). The queue's deep link was a function and nothing more: a
  // reload lost where it had put the reader. `#task=<assistant>/<id>` is the smallest thing that survives one - the
  // page reads it on its first paint that knows the roster (restoreTaskRef below) and takes this same path - and it is
  // written with replaceState, so opening four tasks does not leave four entries in the reader's back history.
  const TASK_HASH = "#task=";
  const taskHashFor = (own, id) => `${TASK_HASH}${encodeURIComponent(own)}/${encodeURIComponent(id)}`;
  function rememberTaskRef(own, id) {
    try {
      const next = taskHashFor(own, id);
      if (window.location.hash !== next) window.history.replaceState(null, "", next);
    } catch {
      /* a page that cannot write its address still opens the task; only the reload is lost */
    }
  }
  let taskHashTried = false;
  function restoreTaskRef() {
    if (taskHashTried) return;
    const hash = String(window.location.hash || "");
    const m = /^#task=([^/]+)\/([^/]+)$/.exec(hash);
    if (!m) {
      taskHashTried = true;
      return;
    }
    let own = "";
    let id = "";
    try {
      own = decodeURIComponent(m[1]);
      id = decodeURIComponent(m[2]);
    } catch {
      taskHashTried = true;
      return;
    }
    // The roster arrives with the first assistant snapshot: until it names the owner there is nothing to open, and
    // the next snapshot calls this again rather than the address being spent on a guess.
    if (!isAssistant(own)) return;
    taskHashTried = true;
    void openTaskRef(own, id);
  }
  async function openTaskRef(assistantId, taskId) {
    const own = String(assistantId || "").trim();
    const id = String(taskId || "").trim();
    if (!showAssistantPane(own, "queue")) {
      showBanner(`task #${id || "?"} names ${own || "no assistant"}, which is not on the board any more - its queue cannot be opened`);
      return false;
    }
    const landed = await queueOpenTask(own, id);
    if (landed) rememberTaskRef(own, id);
    return landed;
  }

  // The chart's owner column chip (M1, M2, A1): that assistant's Chat, with the reader's sentence already started
  // from the row they pressed - "Regarding <project> <worktree> <branch>: " - the caret after the colon and the box
  // focused, so the first keystroke continues it. NOTHING is sent: Enter is still the reader's to press, and a chip
  // that posted on its own would be a message they never wrote. The three fields are the row's own spellings, taken
  // from the chip's data at press time; a row with no branch (or an unnamed tree) simply leaves that part out
  // rather than writing a hole into the sentence.
  function openRegarding(at) {
    const own = String(at?.assistantId || "").trim();
    if (!showAssistantPane(own, "chat")) return false;
    const box = as$(firstBoxId(own));
    if (!box) return false;
    const about = [at.project, at.worktree, at.branch].map((s) => String(s ?? "").trim()).filter(Boolean).join(" ");
    writeBox(box, `Regarding ${about}: `);
    box.focus({ preventScroll: true });
    setCaretOffset(box, readBox(box).length);
    return document.activeElement === box;
  }

  // THE BOX AN ASSISTANT TYPES INTO, on the pane a press just put on screen: the thread's own reply box when that
  // thread has a turn on screen, else the newest reply box the pane draws, else its intro box (an assistant nothing has
  // been asked yet). One lookup for both presses that start a sentence for an assistant - the wave lane's owner chip and
  // the initiative card's assistant row - so they cannot land in two different boxes, or in another assistant's: the
  // host is the pressed assistant's own pane (`hostFor`), never Assistant #1's.
  //
  // THE BOX HAS TO BE THIS ASSISTANT'S (row 1313). The pane's first box is a useful answer only while it is THIS
  // assistant's own session: a box whose thread belongs to another record is another agent's composer, and writing a
  // sentence into it (or walking the history its Up reads) is the leak this lookup used to allow. `mine` is the one
  // test for it, and it answers with the box or with nothing: a stale thread (a hard restart left it behind) still
  // resolves to this assistant's current box, because the owner is read from the box's thread and never guessed from
  // the string the caller held.
  function chatBoxOf(own, thread) {
    const chat = hostFor(own, "chat");
    const want = String(thread || "");
    const mine = (box) => {
      if (!box) return null;
      const t = String((box.dataset && box.dataset.reply) || "");
      if (!t) return null;
      if (t === want) return box;
      const owner = sessionRecords().find((r) => r.threadId === t || (Array.isArray(r.previousThreads) && r.previousThreads.includes(t)));
      return owner && owner.id === own ? box : null;
    };
    return (
      (want ? mine(chat?.querySelector(`.reply-box[data-reply="${CSS.escape(want)}"]`)) : null) ||
      mine(chat?.querySelector(".reply-box[data-reply]")) ||
      as$(firstBoxId(own)) ||
      null
    );
  }

  // A SENTENCE THE READER HAS NOT FINISHED IS KEPT AS THE COMPOSER'S OWN DRAFT, not as text in a box. `writeBox` puts
  // it where the reader sees it; the `input` event is the contract public/app.js's listener on `.reply-box` answers
  // (state.replyDrafts), and THAT map is what the next repaint draws back (restoreReplyDraft/restoreTyping). A write
  // that stopped at the DOM would be erased by the first poll that rebuilt the card - the same lesson row 301 learned
  // from the send's side. The caret goes after the last character, so typing continues the sentence instead of
  // replacing or preceding it. NOTHING IS SENT: Enter stays the reader's to press, and a press that posted on its own
  // would be a message they never wrote.
  function startAssistantLine(box, line) {
    writeBox(box, line);
    try {
      box.dispatchEvent(new Event("input", { bubbles: true }));
    } catch {
      /* a box with no window still holds the words */
    }
    box.scrollIntoView({ block: "center", behavior: "auto" });
    box.focus({ preventScroll: true });
    setCaretOffset(box, readBox(box).length);
    return document.activeElement === box;
  }

  // THE WAVE BAR'S OWNER CHIP (row 291, ask 3): that assistant's Chat, with the reader's question about ONE TASK
  // already typed - "I have a question about #<id> <title>... " - the caret after it and the box focused, so the first
  // keystroke continues the sentence. The same rule as the chart's chip above: NOTHING is sent, Enter stays the
  // reader's to press, and an assistant with no turn yet is handed its intro box rather than an invented one.
  //
  // THE PREFILL IS KEPT AS A DRAFT (startAssistantLine): the composer already holds whatever the reader has typed
  // until it is sent or cleared, and the page's repaints hand that text back; a chip that DISCARDED the sentence when
  // the reader clicked away would throw away words they may have already added a line to, and an accidental press
  // would leave them nothing to return to. Keeping it costs one draft they can select and delete, and the `input`
  // event is what makes it a draft rather than text a repaint would erase.
  function openQuestionAbout(at) {
    const own = String(at?.assistantId || "").trim();
    if (!showAssistantPane(own, "chat")) {
      showBanner(`that task is owned by ${own || "an assistant"}, which is not on the board any more - it has no composer to ask in`);
      return false;
    }
    const rec = sessionById(own);
    const box = chatBoxOf(own, String(rec?.threadId || ""));
    if (!box) return false;
    const id = String(at?.taskId || "").trim();
    const title = String(at?.title || "").replace(/\s+/g, " ").trim();
    return startAssistantLine(box, `I have a question about #${id}${title ? ` ${title}` : ""}... `);
  }

  // THE LINKS TAB'S OWN M BADGE (row 886, ask 3). A link row that names a task carries the board's tag for the
  // assistant that owns it; a press opens THAT assistant's Chat on the thread its queue runs, with the reader's own
  // sentence already typed: "We have a question about <link name> (<url>), related to task #<id>." The sentence is
  // built by public/core/link-owner.js, so the words are one function with a test, and it goes into the composer
  // through `startAssistantLine` - the float's own DRAFT path, the same one the wave lane's owner chip uses. Nothing
  // is sent, Enter stays the reader's, and a repaint hands the sentence back instead of erasing it.
  //
  // A LINK WHOSE TASK IS GONE STILL OPENS. The stored key names the assistant and the id, so the press works even when
  // the row has left that queue; the ROW is what stops claiming ownership (its line says the task is no longer there),
  // and this opener needs nothing from the queue but the assistant's thread.
  function openLinkQuestion(at) {
    const own = String(at?.assistantId || "").trim();
    if (!showAssistantPane(own, "chat")) {
      showBanner(`the link's task was owned by ${own || "an assistant"}, which is not on the board any more - it has no composer to ask in`);
      return false;
    }
    const rec = sessionById(own);
    const box = chatBoxOf(own, String(rec?.threadId || ""));
    if (!box) return false;
    const api = globalThis.wtLinkOwner;
    const line = api && typeof api.questionLine === "function"
      ? api.questionLine({ name: at?.name, url: at?.url, taskId: at?.taskId })
      : `We have a question about ${String(at?.name || "this link")} (${String(at?.url || "")}), related to task #${String(at?.taskId || "").trim()}.`;
    return startAssistantLine(box, line);
  }

  // A queue row is a CONSOLE row. `openAgentThread` opens the project, the row and the card; the reader asked for the
  // TURN too, because the worst landing is a card header in view with the console it is about somewhere below it. So
  // this unfolds the newest turn WHEN IT IS HIS (a live one is open by default, but the reader may have folded it),
  // scrolls that console into the middle of the screen and puts the caret on it. It re-asserts for a moment: a live
  // card is rebuilt on every job frame, so the node the first pass found is gone by the second.
  function openAgentTurn(thread) {
    if (!thread) return;
    openAgentThread(thread);
    const land = () => {
      let card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
      if (!card) return; // not painted yet — the next pass looks again
      // The newest turn, unfolded and on the page it lives on: wtTurnFold writes the three books this card's renderer
      // reads, so a reader who had paged back still lands on the console. `changed` false means it was already in
      // front of them, and then there is nothing to repaint.
      //
      // THE READER'S OWN TURN ONLY. A turn the panel woke stays folded until he clicks it - the fold book's default,
      // asked here through the same predicate it asks (`ownTurn`, which is public/turns.js `turnSource`) - so opening
      // a row must not unfold a watchdog's or a wake's turn under him. His own newest turn still lands open.
      const conv = conversations().find((c) => c.thread === thread);
      const latest = conv?.latest || null;
      if (latest && wtTurnFold.ownTurn(latest) && wtTurnFold.reveal(assistantStateHome(), thread, conv.turns, latest.id).changed) {
        renderConversation(thread);
        // That render replaced the card, so the console below has to be looked up on the new node, not this one.
        card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
        if (!card) return;
      }
      // The newest `pre.job-out` in the card is the turn the agent is on; the ring says which console the click opened.
      const outs = [...card.querySelectorAll("pre.job-out")];
      const out = outs[outs.length - 1];
      if (!out) return;
      programmaticScroll();
      out.scrollIntoView({ block: "center", behavior: "auto" });
      out.setAttribute("tabindex", "-1");
      out.focus({ preventScroll: true });
      out.classList.add("jump");
      setTimeout(() => document.querySelector(`.job[data-thread="${CSS.escape(thread)}"] pre.job-out.jump`)?.classList.remove("jump"), 1600);
    };
    requestAnimationFrame(land);
    setTimeout(land, 120);
    setTimeout(land, 400);
  }

  function alertHtml(a) {
    const draft = a.draft && a.draft.thread ? a.draft : null;
    const conf = draft?.confidence || "";
    const spawn = a.spawn && typeof a.spawn.prompt === "string" ? a.spawn : null;
    const parked = Boolean(a.parked);
    const choices = Array.isArray(a.choices) ? a.choices : [];
    // A parked question is the one alert whose answer settles the run: a single choice is one button, a
    // multi-select question is ticks plus Send (one click must not answer with only the first label), and a
    // typed answer goes over the same call. Draft text is only a suggestion for the box, never a reply.
    const multi = Boolean(a.multiSelect) && choices.length > 0;
    const picks = parkedPicks.get(a.id) || new Set();
    const canSend = Boolean((draft?.text || "").trim()) || (multi && picks.size > 0);
    // The last answer is not a direction: "Doesn't matter" lets the reader answer without preferring either
    // offered choice. It posts its own literal value through the same parked-question route a choice takes, and it
    // is never a denial - `deny` belongs to the permission box and keeps meaning deny there.
    const noPref = (typeof wtClarifyChoice !== "undefined" && wtClarifyChoice && wtClarifyChoice.NO_PREFERENCE) || "Doesn't matter";
    const noPrefChoice =
      parked && choices.length
        ? `<button type="button" class="as-qchoice is-any" data-as-qchoice="${esc(a.id)}" data-choice="${esc(noPref)}" title="answer without choosing either direction - the run is told that the answer carries no preference, and it is not a denial">${esc(noPref)}</button>`
        : "";
    const parkedChoices = parked && choices.length
      ? multi
        ? `<div class="as-choices is-multi">${choices
            .map(
              (c, i) =>
                `<label class="as-qcheck${picks.has(i) ? " on" : ""}"><input type="checkbox" data-as-qpick="${esc(a.id)}" data-qindex="${i}"${picks.has(i) ? " checked" : ""}><span>${esc(stripRecommended(c))}</span></label>`,
            )
            .join("")}${noPrefChoice}</div>`
        : `<div class="as-choices">${choices
            .map(
              (c) =>
                `<button type="button" data-as-qchoice="${esc(a.id)}" data-choice="${esc(c)}" title="send this answer — the agent carries on with it">${esc(stripRecommended(c))}</button>`,
            )
            .join("")}${noPrefChoice}</div>`
      : "";
    // A spawn card is the one alert with a real side effect: one button, and it cuts a worktree. It gets its
    // own action row so "Dismiss" cannot be mistaken for "not now, but keep the prompt".
    // THE PARKED CARD'S THREE PRESSES (queue row 1791, public/assistant/parked-offer.js). The card filed by
    // POST /api/assistant/parked-card carries one `rows` list and three object choices, each naming the queue write
    // its press means; this is the pane that reads that card, so this is where its answers belong. Dismiss stays,
    // because it closes the CARD: the three presses act on the ROWS, and neither this branch nor the module behind it
    // adds a fourth of those.
    const offer = isParkedOffer(a) ? parkedOfferActions(a) : "";
    const actions = spawn
      ? `<button type="button" class="primary" data-as-spawn="${esc(a.id)}">${spawn.existing ? "Start worker there" : "Create worktree &amp; start"}</button>
         <button type="button" data-as-action="dismiss" data-id="${esc(a.id)}">Discard</button>
         <span class="as-err" data-as-err="${esc(a.id)}"></span>`
      : offer
        ? `<button type="button" data-as-action="dismiss" data-id="${esc(a.id)}">Dismiss</button>
           <span class="as-err" data-as-err="${esc(a.id)}"></span>`
      : parked
        ? `${parkedChoices}
         <div class="as-draft-wrap">
           <textarea class="as-draft" data-as-qtext="${esc(a.id)}" rows="2" placeholder="${choices.length ? "or type your own answer" : "type your answer"}">${esc(draft?.text || "")}</textarea>
           <div class="as-draft-meta${(draft?.confidence || "none") === "none" ? " is-none" : ""}">${
             (draft?.confidence || "none") === "none"
               ? "no standing rule covers this"
               : draft.confidence === "rule+choice"
                 ? `a standing rule picks “${esc(stripRecommended(draft.text))}”`
                 : `drafted from ${esc(draft.source || "a rule")}`
           } · the answer unblocks ${esc(assistantThreadName(a.thread))}, it is not a reply</div>
           <div class="as-actions">
             <button type="button" class="primary" data-as-qsend="${esc(a.id)}"${canSend ? "" : " disabled"}>Send answer</button>
             ${a.thread ? `<button type="button" data-as-open="${esc(a.thread)}">Open agent</button>` : ""}
             <button type="button" data-as-action="dismiss" data-id="${esc(a.id)}">Dismiss</button>
             <span class="as-err" data-as-err="${esc(a.id)}"></span>
           </div>
         </div>`
        : `${draft ? `<button type="button" class="primary" data-as-send="${esc(a.id)}" data-thread="${esc(draft.thread)}"${draft.text ? "" : " disabled"}>Send reply</button>` : ""}
         <button type="button" data-as-action="ask" data-id="${esc(a.id)}" title="hand this to the assistant with a digest — one turn, rate limited">Ask assistant</button>
         ${a.thread ? `<button type="button" data-as-open="${esc(a.thread)}">Open agent</button>` : ""}
         <button type="button" data-as-action="dismiss" data-id="${esc(a.id)}">Dismiss</button>
         <span class="as-err" data-as-err="${esc(a.id)}"></span>`;
    return `<div class="as-alert is-${esc(a.severity || "warn")}${spawn ? " is-spawn" : ""}${parked ? " is-parked" : ""}${a.stuck ? " is-stuck" : ""}" data-alert="${esc(a.id)}">
      <div class="as-alert-head">
        <span class="as-rule is-${esc(a.severity || "warn")}">${esc(a.rule)}</span>
        ${a.stuck ? `<span class="as-stuck-chip" title="the spawn watchdog looked for a run in this card's worktree and found none">never started</span>` : ""}
        ${parked && Number(a.asks) > 1 ? `<span class="as-again-chip" title="the panel asks again once an hour while this stays unanswered — this is the same question, not a new one, and it keeps one entry">↻ asked again ${Number(a.asks) - 1}×</span>` : ""}
        ${a.thread ? `<button class="as-thread" data-as-open="${esc(a.thread)}" type="button" title="open that agent's card">${esc(assistantThreadName(a.thread))}</button>` : ""}
        <span class="as-ago">${esc(fmtDur(Date.now() - (Date.parse(a.at) || Date.now())))} ago</span>
      </div>
      <h4>${esc(a.title)}</h4>
      ${a.detail ? `<div class="as-detail">${esc(a.detail)}</div>` : ""}
      ${(a.evidence || []).length ? `<div class="as-ev">${a.evidence.map((e) => `<span>${esc(e.label)} <b>${esc(e.value)}</b></span>`).join("")}</div>` : ""}
      ${draft && !parked ? `<div class="as-draft-wrap">
        <textarea class="as-draft" data-as-draft="${esc(a.id)}" rows="3" placeholder="${conf === "none" ? "No confident answer — write one, or leave it for later" : ""}">${esc(draft.text || "")}</textarea>
        <div class="as-draft-meta${conf === "none" ? " is-none" : ""}">${conf === "none" ? "no standing rule covers this" : `drafted from ${esc(draft.source || conf)}`} · goes into ${esc(assistantThreadName(draft.thread))} as a reply</div>
      </div>` : ""}
      ${offer ? `<div class="as-parked-offer">${offer}</div>` : ""}
      <div class="as-actions">${actions}</div>
    </div>`;
  }

  function typingInside(sel) {
    const el = document.activeElement;
    return Boolean(el && el.closest?.(sel));
  }

  function renderAssistantAlerts(force = false, id = selectedSessionId()) {
    const host = hostFor(id, "alerts");
    if (!host) return;
    const page = assistantStateHome();
    if (!page.assistant) {
      host.innerHTML = `<div class="as-empty">connecting…</div>`;
      return;
    }
    // A poll must not take the draft the reader is writing: the list is only repainted when nothing in it
    // holds the caret, or when the reader's own action asked for it.
    if (!force && typingInside(`#${paneIdFor(id, "alerts")}`)) return;
    // Whose list, and the toggle that says so. The pane belongs to ONE assistant, so it opens on that assistant's own
    // alerts and "All assistants" is a toggle INSIDE it: the whole board in one press, its own list again in the next.
    // The choice is kept per session (`alertAll`), so widening #1's pane cannot widen #2's, and every number beside
    // the list (the sub-tab's count, the header badge, the header's spawn badge) is read at the same scope.
    const everything = page.assistant.alerts || [];
    const every = alertAll.has(id);
    const scope = every ? "all" : id;
    const nameOfId = (x) => sessionById(x)?.name || (x === FIRST_ASSISTANT ? "Assistant #1" : x);
    const counts = { all: everything.length };
    for (const a of everything) counts[alertOwner(a)] = (counts[alertOwner(a)] || 0) + 1;
    const chip = (forScope, label, title) =>
      `<button type="button" data-as-alertwho="${esc(forScope)}" data-as-alertfor="${esc(id)}" aria-pressed="${scope === forScope ? "true" : "false"}" class="${scope === forScope ? "is-on" : ""}" title="${esc(title)}">${esc(label)} <span class="as-n">${counts[forScope] ?? 0}</span></button>`;
    const whoBar = `<div class="as-alert-who" role="group" aria-label="whose alerts">${chip(id, nameOfId(id), `only ${nameOfId(id)}'s alerts — the list, the count beside it and its spawn cards`)}${chip("all", "All assistants", "every assistant's alerts — nothing is hidden in this view")}<span class="as-hint">${
      every ? "every assistant — nothing hidden" : `this assistant's own alerts — ${alertsInScope(everything, id).length} of ${everything.length}`
    }</span></div>`;
    const mine = alertsInScope(everything, id);
    if (!mine.length) {
      const w = (page.assistant.watches || []).filter((x) => x.state !== "done" && (x.assistantId || FIRST_ASSISTANT) === id).length;
      // With one assistant in the panel there is nothing to widen to, so the pane keeps the plain words it always had
      // rather than offering a board that is already on screen.
      const alone = assistantIds().length <= 1;
      const empty = every || alone
        ? `Nothing needs you. ${w ? `Watching ${w} thing${w === 1 ? "" : "s"}.` : "No watches either."} It is still reading the board every ${page.assistant.settings?.seconds ?? 5}s.`
        : `Nothing needs ${esc(nameOfId(id))}. It is still reading the board every ${page.assistant.settings?.seconds ?? 5}s, and the whole board is one press away. <button type="button" data-as-alertwho="all" data-as-alertfor="${esc(id)}">Show all assistants</button>`;
      host.innerHTML = `${whoBar}<div class="as-empty">${empty}</div>`;
      return;
    }
    const alerts = [...mine].sort(
      (a, b) =>
        Number(Boolean(b.spawn)) - Number(Boolean(a.spawn)) ||
        Number(Boolean(b.stuck)) - Number(Boolean(a.stuck)) ||
        String(b.at).localeCompare(String(a.at)),
    );
    // A card the watchdog has already named goes above everything, in its own words: the reader is being told
    // that a spawn they may believe is running was never started, and that is not a list row to scroll for.
    const stuck = alerts.filter((a) => a.spawn && a.stuck);
    const banner = stuck.length
      ? `<div class="as-stuck-banner" role="alert"><b>${stuck.length} spawn card${stuck.length === 1 ? "" : "s"} never started${stuck.length === 1 ? "" : "s"}.</b> ${stuck.length === 1 ? "The card" : "Each card"} below named a worktree and no worker was ever started in it — press ${stuck.length === 1 ? "it" : "one"} to start that worker, or discard ${stuck.length === 1 ? "it" : "it"} so it stops asking.</div>`
      : "";
    // Spawn cards first. They are the only alerts with a button that changes the repository, and the reason
    // they were missed is that they sat among eighty findings — the oldest waiting first, so the card that has
    // been ignored longest is the one at the top.
    const spawns = alerts.filter((a) => a.spawn).sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
    const others = alerts.filter((a) => !a.spawn);
    const parts = [];
    if (spawns.length) {
      const latish = spawns.filter((a) => spawnAge(a) >= SPAWN_WATCH_MS).length;
      parts.push(
        `<div class="as-group-head is-spawn">spawn cards waiting <span class="as-gap"></span><span>${spawns.length}${latish ? ` · ${latish} over 2m` : ""}</span></div>`,
        spawns.map(alertHtml).join(""),
      );
    }
    if (others.length) {
      if (spawns.length) parts.push(`<div class="as-group-head">other alerts <span class="as-gap"></span><span>${others.length}</span></div>`);
      parts.push(others.map(alertHtml).join(""));
    }
    host.innerHTML = `${whoBar}${banner}${parts.join("")}`;
  }

  // ---- the watchlist lives in public/assistant/watches.js, and is handed back here -------------------------
  //
  // The watchlist was cut out of this file into public/assistant/watches.js: one row of a watchlist, the pane
  // that draws one ASSISTANT's list and its add form, the countdown's text, and the clock that runs each deadline
  // down in place once a second. Cut 1 of the four cuts public/assistant.js's card names, and a move rather than
  // a rewrite: the block left this file line for line and nothing was renamed. The new file's header names the
  // range it took, the seam it hands over and the rule that chose it.
  //
  // This file is an IIFE and the pane reads this file's own helpers, so the cut is a factory rather than a set of
  // page globals - the same contract public/queue-cards.js uses. public/assistant/watches.js is a classic script
  // the shell loads before this one, and the helpers are handed in here, once. esc, state and conversations are
  // page-wide already, so the pane reads them itself.
  const { renderAssistantWatches, paintWatchClocks } = window.WMApp.assistantWatches({
    selectedSessionId,
    hostFor,
    paneIdFor,
    typingInside,
    sessionById,
    isAssistant,
    assistantThreadName,
    FIRST_ASSISTANT,
    // The page's own state, or this file's hold when app.js did not load. Handed in because the pane's one-second
    // clock started HERE throws out of the other file if it reads `state` itself (bug #23).
    assistantStateHome,
  });

  // THE PARKED CARD'S THREE PRESSES (public/assistant/parked-offer.js, queue row 1791). The factory is called once,
  // here, and hands back the three names this file's alerts pane reads: the predicate that says an alert is one of
  // these cards, the block that draws its answers beside it, and the press that posts the queue write the card filed
  // with the answer. It is handed the page's own read and POST helpers, so a press updates from the queue's own
  // answer and never from an optimistic copy of it.
  const { isParkedOffer, parkedOfferActions, press: pressParkedOffer } = window.WMApp.parkedOffer({ esc, apiFetch, asPost });

  // ---- scratchpad -----------------------------------------------------------------------------

  // The Pad tab shows the SELECTED assistant's notes. #1's is the `notes` string the polled state carries; an extra
  // assistant's is its own notes.md, read when the tab is open — the same reason the Role tab fetches its charter
  // instead of carrying it in the poll. `padNotes` is that read, keyed by assistant id; the save's own answer
  // refreshes it, and a read older than a few seconds is re-taken so a NOTE a turn harvested while the pad is open
  // shows up without the reader reloading.
  const PAD_FRESH_MS = 10_000;
  const padNotes = new Map();
  const padInflight = new Map();

  function loadPadNotes(id) {
    if (id === FIRST_ASSISTANT) return null;
    if (padInflight.has(id)) return padInflight.get(id);
    const hit = padNotes.get(id);
    if (hit && !hit.error && Date.now() - Number(hit.at || 0) < PAD_FRESH_MS) return null;
    const read = apiFetch(`/api/assistant/notes?assistantId=${encodeURIComponent(id)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        padNotes.set(id, { ...d, at: Date.now() });
      })
      .catch((err) => padNotes.set(id, { assistantId: id, notes: "", error: String((err && err.message) || err), at: Date.now() }))
      .finally(() => {
        padInflight.delete(id);
        // One repaint of the pane on screen, WITHOUT force: a forced paint asks for a read, and a read that repaints
        // itself by force is a spinner with no end.
        if (assistantStateHome().assistantView?.subTab === "pad" && activeSessionId() === id) renderAssistantPad(false, id);
      });
    padInflight.set(id, read);
    return read;
  }

  // The pad for one assistant, or null while its file is being read. #1 never needs a read: its text is in the state
  // every paint already carries.
  function padFor(id) {
    if (id === FIRST_ASSISTANT)
      return {
        assistantId: id,
        notes: assistantStateHome().assistant?.notes || "",
        file: false,
        path: "",
        exists: true,
        cap: Number(assistantStateHome().assistant?.notesCap) || 0,
        noteCap: Number(assistantStateHome().assistant?.noteCap) || 0,
        lines: Array.isArray(assistantStateHome().assistant?.noteLines) ? assistantStateHome().assistant.noteLines : [],
        error: null,
      };
    const hit = padNotes.get(id);
    if (hit) {
      loadPadNotes(id); // a stale hit re-reads behind this paint
      return hit;
    }
    loadPadNotes(id);
    return null;
  }

  // A pad's controls are per assistant: two panes exist at once, so a second `#as-notes` would let the save read the
  // hidden #1 box. #1 keeps the ids every harness already drives; an extra assistant's are suffixed with its number.
  const padId = (name, id) => (id === FIRST_ASSISTANT ? name : `${name}-${String(id).replace(/^assistant-/, "")}`);

  function renderAssistantPad(force = false, id = selectedSessionId()) {
    const host = hostFor(id, "pad");
    if (!host || !assistantStateHome().assistant) return;
    if (!force && typingInside(`#${paneIdFor(id, "pad")}`)) return;
    const a = assistantStateHome().assistant;
    // Whose pad this is: the pane's own assistant. #1's notes are the string the polled state carries; every other
    // assistant's are its own notes.md, read when its pane is open.
    const who = id;
    const owner = sessionById(who);
    // Its OWN standing rules: the server sends every assistant's list on its own record, so #2's pane shows #2's
    // rules and the ✕ beside one names #2. `a.rules` is Assistant #1's list and is the fallback for a page whose
    // first /api/assistant answer has not landed yet.
    const rules = (Array.isArray(owner?.rules) ? owner.rules : a.rules) || [];
    const pad = padFor(who);
    // How full the pad is, against the SAME cap a turn reads it at. The box says the number and Save is refused
    // past it — the server refuses it too (413), so this is the same rule drawn before the press rather than a
    // second opinion. padOver is the value at PAINT time; the input listener below keeps it current while typing.
    const padCap = Number(pad?.cap) || 0;
    const padLen = String(pad?.notes || "").length;
    const padOver = padCap > 0 && padLen > padCap;
    // Every note line, with its OWN length: the total above says how full the pad is, and this says which line is
    // taking the room and whether it was clipped to the per-note cap. The server computes `lines` (lib/assistant/
    // notes-file.js `noteLines`), so the page cannot disagree with the cap that clipped them.
    const noteCap = Number(pad?.noteCap) || 0;
    const noteRows = Array.isArray(pad?.lines) ? pad.lines : [];
    // A cut line names the journal entry that holds its full text (`[cut - full note j42]`). One hint under the
    // list says how to read that entry back; it is drawn only when at least one line carries a locator.
    const noteReadHint = noteRows.some((l) => l.locator)
      ? `<div class="as-hint">A cut note names its journal entry; the full text is in GET /api/state (journal[].id).</div>`
      : "";
    const noteList = noteRows.length
      ? `<div class="as-hint">Each note, with its own length:</div>${noteRows
          .map((l) => {
            const text = String(l.text || "");
            const shown = text.length > 96 ? `${text.slice(0, 96)}…` : text;
            const chars = Number(l.chars) || 0;
            const cap = Number(l.cap) || noteCap;
            const bad = l.clipped ? " is-bad" : "";
            const where = l.locator ? ` · ${l.locator}` : "";
            // A line stored over the cap before the write rule existed is MARKED, not passed off as the reader's own
            // text: the count already reads 500/200, and the sentence says why it cannot happen again.
            const over = l.over ? " · over the cap, stored before the write rule" : "";
            const why = l.over
              ? `This note is ${chars} characters against a ${cap}-character cap: it was stored before the write rule and reads as clipped`
              : `This note's characters${l.clipped ? " (clipped to the per-note cap)" : ""}`;
            return `<div class="as-line" data-as-notelen="${chars}" data-as-notecap="${cap}" data-as-noteover="${l.over ? "1" : "0"}" data-as-notelocator="${esc(l.locator || "")}"><span class="as-hint${bad}" title="${esc(text)}">${esc(shown)}</span><span class="as-hint${bad}" title="${esc(why)}">${chars}/${cap}${esc(where)}${esc(over)}</span></div>`;
          })
          .join("")}${noteReadHint}`
      : "";
    const notesGroup = pad
      ? `<div class="as-group">
        <h4>Notes — read on every turn</h4>
        <textarea class="as-note-box" id="${padId("as-notes", who)}" data-as-padbox="${esc(who)}" data-as-cap="${padCap}" rows="6" placeholder="What it should remember: how this project deploys, which agents are doing what, an answer you gave today…">${esc(pad.notes || "")}</textarea>
        <div class="as-actions">
          <button id="${padId("btn-as-notes", who)}" data-as-padsave="${esc(who)}" type="button" class="primary"${padOver ? " disabled" : ""}>Save notes</button>
          <span class="as-hint${padOver ? " is-bad" : ""}" data-as-padcap="${esc(who)}" title="${esc(pad.path || "")}">${padCap ? `${padLen}/${padCap} chars - a turn reads exactly ${padCap}${padOver ? " · over the cap, Save is refused" : ""}` : ""}</span>
          <span class="as-err" id="${padId("as-pad-err", who)}">${esc(pad.error || "")}</span>
          <span class="as-hint">${pad.file ? "kept in this assistant's own notes.md" : "kept on the server in assistant.json"}</span>
        </div>
        ${noteList}
      </div>`
      : `<div class="as-group">
        <h4>Notes — read on every turn</h4>
        <div class="as-help">reading ${esc(owner?.name || who)}'s notes…</div>
      </div>`;
    host.innerHTML = `
      ${notesGroup}
      <div class="as-group">
        <h4>Standing rules — its only confident answers</h4>
        <div class="as-line">
          <label class="as-hint" title="The reader's permission for one consolidation pass: merge rules, drop one, move one into the charter, set the role prompt. A snapshot of the before state is written first."><input type="checkbox" data-as-padgrant="${esc(who)}" ${owner?.consolidate?.granted ? "checked" : ""}/> allow this assistant to consolidate its own rules</label>
        </div>
        ${rules.map((r) => `<div class="as-rule-row${r.by === "assistant" ? " is-by-assistant" : ""}"><span class="as-rule-name">${esc(r.text)}${r.by === "assistant" ? `<i class="as-rule-by" title="the assistant wrote this one; delete it if it is wrong">assistant</i>` : ""}${r.rewritten ? `<i class="as-rule-by" title="a consolidation summary; the original is in the pass's snapshot">rewritten</i>` : ""}${r.safety ? `<i class="as-rule-by" title="pinned: the twelve-seat window never leaves this one out, and a pass may not drop or unpin it">safety</i>` : ""}</span><button type="button" data-as-unrule="${esc(r.id)}" data-as-rulefor="${esc(who)}" title="remove this rule">✕</button></div>`).join("") || `<div class="as-help">None yet. A rule is an answer you have given once and do not want to give twice.</div>`}
        <div class="as-form">
          <div class="as-line">
            <input id="${padId("as-rule-text", who)}" class="as-grow" placeholder="e.g. Deploy to QA, never PROD, from a worktree agent" />
            <button id="${padId("btn-as-rule", who)}" data-as-padrule="${esc(who)}" type="button">Add rule</button>
          </div>
        </div>
      </div>
      <div class="as-group">
        <h4>Journal</h4>
        <div class="as-journal">${
          (a.journal || [])
            .map((j) => `<div><span class="t">${esc(new Date(j.at).toLocaleTimeString())}</span> <span class="k">${esc(j.kind)}${j.id ? ` ${esc(j.id)}` : ""}</span> ${esc(j.text)}</div>`)
            .join("") || `<div class="as-help">quiet</div>`
        }</div>
      </div>`;
  }

  /**
   * The Pad tab's save, for the assistant the pane is showing. A REFUSAL IS THE SERVER'S SENTENCE, shown verbatim:
   * the route answers 413 with the cap and the size it saw (lib/assistant/notes-file.js `notesRuleFor`), so the
   * reader reads the limit and the number rather than a generic failure. The whole-file guard below is the press-time
   * copy of that rule (Save is disabled in the same state); the per-note half is left to the route, which is the only
   * side that sees the stored line it would have clipped.
   * @returns {Promise<boolean>} true when the pad was saved, false when the reader has a sentence to read instead.
   */
  async function savePad(who, button = null) {
    const box = as$(padId("as-notes", who));
    const text = String(box?.value || "");
    const cap = Number(box?.dataset?.asCap) || 0;
    if (cap > 0 && text.length > cap) {
      // The cap is what a turn reads, so an over-cap paste is refused HERE as well as on the route: a reader who
      // pasted past it has to prune, not discover later that the panel kept a tail they never saw.
      setErr(padId("as-pad-err", who), `the notes are ${text.length} characters and the cap is ${cap} - prune the oldest lines and save again`);
      return false;
    }
    if (button) button.disabled = true;
    try {
      // The save goes to the assistant the pad is showing. #1 keeps its store's string; an extra assistant writes
      // its own notes.md, and the answer carries the text it actually kept.
      const d = await asPost("/api/assistant/notes", { text, assistantId: who });
      // The answer carries the whole assistant state beside the pad; the cache keeps only the pad.
      if (who !== FIRST_ASSISTANT) padNotes.set(who, { ...d, assistant: undefined, at: Date.now() });
      renderAssistantPad(true, who);
      return true;
    } catch (err) {
      // The refusal names the cap and the size; a generic failure would hide both numbers from the reader.
      setErr(padId("as-pad-err", who), err.message);
      return false;
    } finally {
      if (button) button.disabled = false;
    }
  }

  // ---- end scratchpad ---------------------------------------------------------------------------

  // ---- messages ------------------------------------------------------------------------------

  // The board is the whole seven-day conversation, so it is NOT in the polled state (which is re-sent on
  // every board event): this pane reads it from its own route, and re-reads it on the panel's refresh
  // clock while it is the tab on screen. Nothing is cached between reads — the server builds the view per
  // request from the job store and the assistant's journal — so there is no second copy of the log here to
  // prune at seven days, and no way for this pane to drift from what the panel actually recorded.
  const MSG_REFRESH_MS = 15000;
  const MSG_RETRY_MS = 5000;
  const MSG_TEXT_CHARS = 320;
  let msgBoard = null; // the last answer from the server
  let msgErr = "";
  let msgAt = 0;
  let msgTried = false;
  let msgDir = "all"; // the in-tab chip: all | out | in
  // WHOSE messages a pane shows. Each assistant's Messages pane opens on ITS OWN split, and "All" is a toggle INSIDE
  // that pane — the whole board in one press, its own split again in the next. `msgAll` is keyed by session, so
  // widening #1's pane never widens #2's. This is a CLIENT filter over the one answer the server sends, so the counts
  // and the entry set cannot disagree about what "All" means.
  const msgAll = new Set(); // the sessions whose messages pane is widened to the whole board
  const msgScopeOf = (id) => (msgAll.has(id) ? "all" : id);
  const msgOpen = new Set(); // entries the reader expanded — a repaint must not fold them back up

  async function loadMessages(force = false) {
    if (!force && msgTried && Date.now() - msgAt < MSG_RETRY_MS) return;
    msgTried = true;
    try {
      const r = await apiFetch("/api/assistant/messages");
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      msgBoard = d.messages || null;
      msgErr = "";
    } catch (err) {
      msgErr = String((err && err.message) || err);
    }
    msgAt = Date.now();
    renderAssistantMessages();
  }

  const msgClip = (s, n) => {
    const t = String(s ?? "");
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  };

  // Which way the message went, in words. Never colour alone: the direction is a sentence on the entry
  // itself, and the same sentence is in the entry's accessibility label.
  function msgDirLabel(e) {
    const onAssistant = e.thread === assistantStateHome().assistantThread;
    const thread = onAssistant ? "the assistant" : e.thread || "(no thread)";
    if (e.dir === "in") return onAssistant ? "the assistant → you" : `${thread} → assistant`;
    if (e.from === "you") return `you → ${thread}`;
    if (e.from === "panel") return `the panel → ${thread}`;
    return onAssistant ? "the board → the assistant" : `assistant → ${thread}`;
  }

  function msgTimeHtml(e) {
    const at = Date.parse(e.at);
    if (!Number.isFinite(at)) return `<span class="as-ago">—</span>`;
    return `<span class="as-ago" title="${esc(new Date(at).toLocaleString())}">${esc(relTime(e.at))} ago</span>`;
  }

  function msgMetaHtml(e) {
    const chip = (label, value, title = "") => `<span title="${esc(title || `${label}: ${value}`)}">${esc(label)} <b>${esc(value)}</b></span>`;
    const bits = [];
    if (e.dir === "out") {
      if (e.status) bits.push(chip("run", e.status));
      // A wake runs in the assistant's own thread and is filed under the thread it was about: say so,
      // because "ran in" is the one thing a reader could otherwise get wrong about it.
      if (e.ranIn && e.ranIn !== e.thread) bits.push(chip("ran in", e.ranIn, "the thread this turn actually ran in — it is filed under the thread it was woken about"));
      if (e.worktree) bits.push(chip("tree", tailPath(e.worktree, 2), e.worktree));
      if (e.branch) bits.push(chip("branch", e.branch));
      return bits;
    }
    const c = e.completion;
    if (c) {
      bits.push(chip("ended", `${c.word}${c.reason ? ` — ${msgClip(c.reason, 100)}` : ""}`, `the run ended ${c.word}${c.reason ? `: ${c.reason}` : ""}`));
      if (c.duration) bits.push(chip("took", c.duration));
      if (c.branch) bits.push(chip("branch", c.branch));
      if (c.worktree) bits.push(chip("tree", tailPath(c.worktree, 2), c.worktree));
      if (c.commits !== null) bits.push(chip("commits", String(c.commits)));
      if (c.treeExists === false) bits.push(`<span>its worktree is no longer on disk</span>`);
      else if (c.treeNote) bits.push(`<span title="${esc(c.treeNote)}">${esc(msgClip(c.treeNote, 80))}</span>`);
    }
    if (e.empty && e.wordsFrom) bits.push(chip("held", e.wordsFrom, e.wordsFrom));
    const q = e.question;
    if (q) {
      if (q.choices.length) bits.push(chip(q.multiSelect ? "choices (multi-select)" : "choices", q.choices.join(" · ")));
      if (q.answered) bits.push(chip("answered", q.answer, "the answer the panel sent back"));
      else if (q.withdrawn) bits.push(`<span>it left without an answer — withdrawn, timed out, or answered on another surface</span>`);
      else bits.push(chip("waiting", "still parked on it"));
    }
    return bits;
  }

  // The report path is the way the reader opens what the worker wrote, so it is a real control rather than
  // text: the panel's own open (an editor) and its own copy, on the path the record holds.
  function msgReportHtml(e) {
    const r = e.report;
    if (!r || !r.path) return "";
    return `<div class="as-msg-report">
      <span class="as-hint">report</span>
      <button type="button" class="as-msg-path mono" data-open-path="${esc(r.path)}" title="open ${esc(r.path)}">${esc(r.path)}</button>
      <button type="button" class="as-msg-copy mono" data-copy-path="${esc(r.path)}" title="copy this path">copy</button>
      ${Number.isFinite(Number(r.bytes)) && r.bytes ? `<span class="as-hint">${esc(fmtBytes(r.bytes))}</span>` : ""}
    </div>`;
  }

  // An entry whose text the panel no longer holds says what it is holding instead of showing an empty
  // box: a run that ended with nothing recorded, a question that left unanswered, a turn that is gone
  // from the store but still in the journal.
  function msgMissingText(e) {
    if (e.kind === "final") return "this turn ended with no final message and no transcript left in the store — the panel watched it end and holds nothing it said";
    if (e.kind === "answer") return "the question left without an answer (withdrawn, timed out, or answered on another surface)";
    if (e.kind === "question") return "the question itself is no longer in the store — only that it was asked, and the answer below";
    return "the panel holds no text for this entry";
  }

  // The assistant's own command lines, drawn as the tool card (public/core/assistant-command.js): the same frame
  // the board's tail uses, with the body folded to two lines. "" when the text holds no TITLED command line, which
  // is what leaves every other message's body exactly as it was drawn before.
  function msgCommandCards(text, scope) {
    const mod = globalThis.wtAssistantCommand;
    if (!mod || typeof mod.cardsHtml !== "function") return "";
    return mod.cardsHtml(text, { scope, open: assistantStateHome().codeBoxOpen, renderText: (line) => `<div class="as-msg-line">${esc(line)}</div>` });
  }

  function msgEntryHtml(e) {
    const kind = (msgBoard?.kinds || {})[e.kind] || {};
    const dir = msgDirLabel(e);
    const label = kind.label || e.kind;
    const text = String(e.text || "");
    const long = text.length > MSG_TEXT_CHARS;
    const open = msgOpen.has(e.id);
    const meta = msgMetaHtml(e);
    const report = msgReportHtml(e);
    // A reply's command lines are drawn as cards here too: the transcript is where the reader meets them after the
    // fact, and the emoji, the recipient and the title are the three things a row of prose cannot give at a glance.
    // The module is asked only for the text actually being shown, so a clipped message clips its cards as well.
    const cmd = msgCommandCards(long && !open ? text.slice(0, MSG_TEXT_CHARS) : text, `msg|${e.id}`);
    const cut = e.clipped ? `<span class="as-msg-cut"> (the panel clipped this message at its own cap)</span>` : "";
    const body = !text.trim()
        ? `<div class="as-msg-text is-missing">${esc(msgMissingText(e))}</div>`
        : cmd
          ? `<div class="as-msg-text is-cards">${cmd}${cut}</div>`
          : `<div class="as-msg-text">${esc(long && !open ? `${text.slice(0, MSG_TEXT_CHARS)}…` : text)}${cut}</div>`;
    const aria = `${dir}, ${label}, ${relTime(e.at)} ago: ${msgClip(text.replace(/\s+/g, " "), 160) || msgMissingText(e)}`;
    return `<div class="as-msg is-${e.dir}" role="listitem" data-msg="${esc(e.id)}" data-dir="${e.dir}" aria-label="${esc(aria)}">
      <div class="as-msg-head">
        <span class="as-msg-dir">${esc(dir)}</span>
        <span class="as-msg-kind" title="${esc(kind.hint || "")}">${esc(label)}</span>
        ${e.source === "journal" ? `<span class="as-msg-src" title="the panel's job store no longer holds this turn — the assistant's own journal is what is left of it">from the journal</span>` : ""}
        ${msgTimeHtml(e)}
      </div>
      ${body}
      ${long ? `<button type="button" class="as-msg-more" data-as-msg-more="${esc(e.id)}" aria-expanded="${open ? "true" : "false"}">${open ? "show less" : `show the whole message (${text.length} chars)`}</button>` : ""}
      ${meta.length ? `<div class="as-msg-meta">${meta.join("")}</div>` : ""}
      ${report}
    </div>`;
  }

  function msgGroupHtml(g) {
    const name = g.name || g.thread || "(no thread)";
    return `<div class="as-msg-thread${g.assistant ? " is-assistant" : ""}" role="list" aria-label="${esc(`${name}: ${g.count} message${g.count === 1 ? "" : "s"}, newest ${relTime(g.newestIso)} ago`)}">
      <div class="as-msg-thread-head">
        <button type="button" class="as-thread" data-as-open="${esc(g.thread || "")}" title="open that agent's card">${esc(name)}</button>
        ${g.thread && g.thread !== name ? `<span class="as-hint mono">${esc(g.thread)}</span>` : ""}
        ${g.project ? `<span class="as-hint">${esc(g.project)}</span>` : ""}
        <span class="as-hint">${g.count} message${g.count === 1 ? "" : "s"}</span>
        <span class="as-ago" title="${esc(new Date(g.newest).toLocaleString())}">${esc(relTime(g.newestIso))} ago</span>
      </div>
      ${g.entries.map(msgEntryHtml).join("")}
    </div>`;
  }

  function renderAssistantMessages(id = selectedSessionId()) {
    const host = hostFor(id, "messages");
    if (!host) return;
    if (!msgTried) {
      void loadMessages();
      return;
    }
    const b = msgBoard;
    if (!b) {
      host.innerHTML = `<div class="as-empty">${msgErr ? `could not read the message board: ${esc(msgErr)}` : "reading the message board…"}</div>`;
      return;
    }
    const scroller = host.closest(".as-body");
    const keepScroll = scroller ? scroller.scrollTop : 0;
    // Every entry the board holds, with its owner made explicit. The server stamps each one; a payload from an
    // older panel (or a direct caller of buildMessages) reads as Assistant #1's, which is what absence meant.
    const all = (b.groups || []).flatMap((g) => g.entries.map((e) => ({ ...e, assistantId: e.assistantId || FIRST_ASSISTANT })));
    const ids = assistantIds();
    // The pane's own split, or the whole board when this assistant's All toggle is on. Both the rows and the counts
    // are read off this list, so a chip's number is the number of rows pressing it will show.
    const who = msgScopeOf(id);
    const nameOfId = (x) => sessionById(x)?.name || (x === FIRST_ASSISTANT ? "Assistant #1" : x);
    const inWho = who === "all" ? all : all.filter((e) => e.assistantId === who);
    const dirs = ["all", "out", "in"];
    const dirLabel = { all: "All", out: "Sent", in: "Received" };
    const dirCount = {
      all: inWho.length,
      out: inWho.filter((e) => e.dir === "out").length,
      in: inWho.filter((e) => e.dir === "in").length,
    };
    const groups = (b.groups || [])
      .map((g) => ({
        ...g,
        entries: g.entries
          .map((e) => ({ ...e, assistantId: e.assistantId || FIRST_ASSISTANT }))
          .filter((e) => (msgDir === "all" || e.dir === msgDir) && (who === "all" || e.assistantId === who)),
      }))
      .filter((g) => g.entries.length);
    const shown = groups.reduce((n, g) => n + g.entries.length, 0);
    const chips = dirs
      .map((d) => `<button type="button" data-as-msgdir="${d}" aria-pressed="${msgDir === d ? "true" : "false"}" class="${msgDir === d ? "is-on" : ""}" title="${d === "all" ? "both directions, thread by thread" : d === "out" ? "what the assistant (or the panel) sent them" : "what they sent back"}">${dirLabel[d]} <span class="as-n">${dirCount[d]}</span></button>`)
      .join("");
    // The pane's two scopes: this assistant's own split (what the pane opens on) and All. `data-as-msgfor` names which
    // session's pane the press belongs to, so one pane widening never moves another's.
    const whoCount = { all: all.length };
    for (const x of ids) whoCount[x] = 0;
    for (const e of all) whoCount[e.assistantId] = (whoCount[e.assistantId] || 0) + 1;
    const whoChip = (forScope, label, title) =>
      `<button type="button" data-as-msgwho="${esc(forScope)}" data-as-msgfor="${esc(id)}" aria-pressed="${who === forScope ? "true" : "false"}" class="${who === forScope ? "is-on" : ""}" title="${esc(title)}">${esc(label)} <span class="as-n">${whoCount[forScope] ?? 0}</span></button>`;
    const whoChips = `${whoChip(id, nameOfId(id), `only ${nameOfId(id)}'s messages`)}${whoChip("all", "All assistants", "every assistant's messages — nothing is hidden in this view")}`;
    const windowLine = `<div class="as-msg-bar">
      <span class="as-msg-window" title="the window is fixed at seven days, computed from each message's own timestamp — nothing older is shown here, whatever the store still holds">the last ${b.windowDays} days</span>
      <span class="as-hint">since ${esc(new Date(b.since).toLocaleString())}</span>
      <span class="as-hint">${b.shown} entr${b.shown === 1 ? "y" : "ies"} in ${b.counts?.threads ?? 0} thread${(b.counts?.threads ?? 0) === 1 ? "" : "s"} · ${b.counts?.out ?? 0} sent · ${b.counts?.in ?? 0} received</span>
      <span class="as-hint">${who === "all" ? "every assistant, nothing hidden" : `narrowed to ${esc(nameOfId(who))} — ${shown} of ${b.shown}`}</span>
      <span class="as-hint" title="what the view was built from: the runs this panel still holds, and the assistant's own journal. An entry the store no longer holds is marked 'from the journal' where it appears.">from ${b.counts?.jobs ?? 0} runs and ${b.counts?.journal ?? 0} journal lines${b.counts?.fromJournal ? ` · ${b.counts.fromJournal} journal-only` : ""}</span>
    </div>`;
    const capLine = b.capped
      ? `<div class="as-msg-cap" title="the cap is applied on the server, so the page never receives more than this">showing the newest ${b.shown} of ${b.total} messages in the window — the older ${b.dropped} are still in the stores, past the ${b.cap}-entry cap this view reads with</div>`
      : "";
    let list;
    if (!shown) {
      // With one assistant in the panel, its split IS the board: the plain words, with no "one press away" the reader
      // would press and get the same list back.
      const alone = ids.length <= 1;
      if (who !== "all" && !alone) {
        list = `<div class="as-empty">Nothing from ${esc(nameOfId(who))} in the last ${b.windowDays} days${msgDir === "all" ? "" : ` (${msgDir === "out" ? "sent" : "received"})`}. The whole board is still on this pane — nothing is hidden behind this view. <button type="button" data-as-msgwho="all" data-as-msgfor="${esc(id)}">Show all assistants</button></div>`;
      } else if (msgDir !== "all") {
        list = `<div class="as-empty">No ${msgDir === "out" ? "sent" : "received"} messages in the last ${b.windowDays} days. ${b.shown} message${b.shown === 1 ? "" : "s"} exist in this window in the other direction. <button type="button" data-as-msgdir="all">Show all</button></div>`;
      } else {
        list = `<div class="as-empty">Nothing in the last ${b.windowDays} days (since ${esc(new Date(b.since).toLocaleString())}). The panel holds ${b.counts?.jobs ?? 0} run${(b.counts?.jobs ?? 0) === 1 ? "" : "s"} and the assistant's journal ${b.counts?.journal ?? 0} line${(b.counts?.journal ?? 0) === 1 ? "" : "s"}, and not one of them is a message newer than that — an empty tab here is not an empty board.</div>`;
      }
    } else {
      list = groups.map(msgGroupHtml).join("");
    }
    host.innerHTML = `${windowLine}${capLine}<div class="as-msg-people" role="group" aria-label="whose messages to show">${whoChips}</div><div class="as-msg-chips" role="group" aria-label="which direction to show">${chips}</div>${list}`;
    if (scroller) scroller.scrollTop = keepScroll;
  }

  // ---- end messages ---------------------------------------------------------------------------

  // ---- the role editor: name, description, prompt and charter of ONE role --------------------------------------

  // THE ROLE TAB EDITS A ROLE, not one assistant's copy of one. A role is the library's record of a job: what it
  // is called, the one line that says what it is for, the short instruction its turns begin with, and the long
  // charter. Every assistant that runs the role reads these four fields, and which role an assistant runs is its
  // Settings' business — this pane names no assistant and carries no per-assistant copy.
  //
  // The library's metadata rides the polled state (`state.assistant.roles`: name, remit and size, never the text).
  // The text is read for the ONE role the picker shows, through `GET /api/assistant/role/charter`, and written back
  // through the same route's PUT — one read and one write per role, never a 20 KB body on the poll.
  let rolePick = ""; // the role id the editor shows; "" means the default below
  let roleDoc = null; // what the read landed: {id, name, description, prompt, text, cap, mtime}
  let roleDraft = null; // the reader's edits since that read: {name, description, prompt, text}, or null
  let roleLoading = ""; // the role id a read is in flight for, so the boxes say "reading…" rather than lie
  let roleSeq = 0; // bumped per read: a slow answer for a role the reader has moved off is dropped
  let roleFailed = ""; // the role id whose read failed, so a repaint does not re-request it in a loop
  let roleErr = "";
  let roleAsk = null; // {kind:"switch", roleId} — leaving unsaved edits behind, answered inside the tab
  let roleLoadedAt = 0;

  // The role the pane opens on: the one the session the reader last had open runs, else the library's first. An id
  // the library no longer holds reads the same way, rather than leaving the editor blank.
  function roleDefault() {
    const own = String(sessionById(lastSession)?.roleId || "");
    const list = assistantStateHome().assistant?.roles || [];
    if (own && list.some((r) => r.id === own)) return own;
    return String(list[0]?.id || "");
  }
  function roleShown() {
    const list = assistantStateHome().assistant?.roles || [];
    const pick = String(rolePick || "");
    return pick && list.some((r) => r.id === pick) ? pick : roleDefault();
  }
  const roleMetaOf = (id) => (assistantStateHome().assistant?.roles || []).find((r) => r.id === id) || null;
  const roleLoadedFor = () => (roleDoc && roleDoc.id === roleShown() ? roleDoc : null);

  // What the boxes hold: the reader's draft when there is one, otherwise the role as it was read.
  function roleValues() {
    const d = roleDraft || roleLoadedFor();
    return {
      name: String(d?.name ?? ""),
      description: String(d?.description ?? ""),
      prompt: String(d?.prompt ?? ""),
      text: String(d?.text ?? ""),
    };
  }

  function loadRoleText(roleId = roleShown()) {
    const id = String(roleId || "");
    if (!id) return Promise.resolve();
    // A different subject: drop the previous role's text before the read, so the boxes never show one role's words
    // under another role's name.
    if (roleDoc && roleDoc.id !== id) roleDoc = null;
    roleDraft = null;
    roleAsk = null;
    roleFailed = "";
    roleErr = "";
    roleLoading = id;
    const seq = ++roleSeq;
    return apiFetch(`/api/assistant/role/charter?roleId=${encodeURIComponent(id)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        if (seq !== roleSeq) return;
        roleDoc = {
          id: String(d.role?.id || id),
          name: String(d.role?.name || ""),
          description: String(d.role?.description || ""),
          prompt: String(d.prompt ?? ""),
          text: String(d.text ?? ""),
          cap: Number(d.cap) || Number(d.role?.cap) || 0,
          mtime: Number.isFinite(Number(d.mtime)) ? Number(d.mtime) : null,
        };
        roleDraft = null;
        roleLoadedAt = Date.now();
        roleErr = "";
      })
      .catch((err) => {
        if (seq !== roleSeq) return;
        roleFailed = id;
        roleErr = String((err && err.message) || err);
      })
      .finally(() => {
        if (seq !== roleSeq) return;
        roleLoading = "";
        renderAssistantRole(true);
      });
  }

  // What Save posts: exactly what is in the boxes. Read from the DOM rather than from `roleDraft`, because a press
  // is the moment the page must believe its own fields, and a repaint in between may have moved the draft.
  function roleForm() {
    const doc = roleLoadedFor();
    return {
      name: String(as$("as-role-name")?.value ?? doc?.name ?? ""),
      description: String(as$("as-role-description")?.value ?? doc?.description ?? ""),
      prompt: String(as$("as-role-prompt")?.value ?? doc?.prompt ?? ""),
      text: String(as$("as-role-text")?.value ?? doc?.text ?? ""),
    };
  }

  function roleDirty() {
    const doc = roleLoadedFor();
    if (!doc) return false;
    const v = roleValues();
    return v.name !== doc.name || v.description !== doc.description || v.prompt !== doc.prompt || v.text !== doc.text;
  }

  // What the box holds, in the reader's words: the role as it was read, or edits that have not been saved.
  function roleHoldsLabel() {
    if (roleDirty()) return "edited here, not saved";
    return "the role's own text";
  }

  // The sentence beside the buttons: what Save writes, and when this role was read.
  function roleSaveSentence() {
    const doc = roleLoadedFor();
    if (roleLoading) return `reading the ${roleMetaOf(roleLoading)?.name || "role"}…`;
    if (!doc) return roleErr ? "the role could not be read — pick it again to retry" : "reading the role…";
    if (roleDirty()) return "edited here, not saved yet — Save writes all four fields to this role";
    return `read ${relTime(new Date(roleLoadedAt).toISOString())} ago — Save writes all four fields to this role`;
  }

  function renderAssistantRole(force = false) {
    const host = as$("as-role");
    if (!host || !assistantStateHome().assistant) return;
    if (!force && typingInside("#as-role")) return;
    const roles = assistantStateHome().assistant.roles || [];
    const shown = roleShown();
    const doc = roleLoadedFor();
    // The picker moved (or the pane opened) and this role's text is not here yet: ask for it. `roleFailed` keeps a
    // refused read from being retried on every poll; a pick clears it.
    if (shown && !doc && roleLoading !== shown && roleFailed !== shown) void loadRoleText(shown);
    const values = roleValues();
    const cap = Number(doc?.cap) || Number(roleMetaOf(shown)?.cap) || 0;
    const over = cap > 0 && values.text.length > cap;
    const pct = cap ? Math.round((values.text.length / cap) * 100) : 0;
    const loading = Boolean(shown) && !doc && !roleFailed;
    const off = loading ? " disabled" : "";
    const options = roles
      .map((r) => `<option value="${esc(r.id)}"${r.id === shown ? " selected" : ""}>${esc(r.name)}</option>`)
      .join("");
    // Leaving the editor with text the reader has not saved: asked INLINE (never a browser dialog), with the words
    // kept on screen while they answer, so a pick cannot silently discard an edit.
    const ask = roleAsk
      ? `<div class="as-ask" id="as-role-ask" role="alert"><span class="as-ask-what">This role has edits you have not saved. Switching to ${esc(roleMetaOf(roleAsk.roleId)?.name || "another role")} replaces them.</span><button type="button" data-as-roleask="keep">Keep editing</button><button type="button" data-as-roleask="switch" class="primary">Switch</button></div>`
      : "";
    host.innerHTML = `
      <div class="as-group" data-as-roletop>
        <h4>Role <span class="as-hint" data-as-rolecount>${roles.length ? `${roles.length} role${roles.length === 1 ? "" : "s"} in this panel` : "no roles yet — Create role makes the first one"}</span></h4>
        <div class="as-line">
          <label class="as-role-field" title="which role this tab edits — the panel's role library. Picking one reads that role's own four fields; it changes no assistant">role
            <select id="as-role-pick" data-as-role-pick${roles.length ? "" : " disabled"}>${options}</select></label>
        </div>
      </div>
      <div class="as-group">
        <h4>What this role is for</h4>
        <p class="as-help">The name is what the picker, the board and every turn call this role; the description is the one line that says what it is for.</p>
        <div class="as-line">
          <label class="as-role-field" title="the role's name — 80 characters at most">name
            <input type="text" id="as-role-name" maxlength="80" spellcheck="false" placeholder="e.g. PR Reviewer" value="${esc(values.name)}"${off}></label>
        </div>
        <label class="as-role-caption" for="as-role-description">description</label>
        <textarea class="as-note-box" id="as-role-description" rows="2" maxlength="400" spellcheck="false" placeholder="what this role is for, in one line"${off}>${esc(values.description)}</textarea>
      </div>
      <div class="as-group">
        <h4>The prompt</h4>
        <p class="as-help">The prompt is the short instruction every turn of this role begins with.</p>
        <textarea class="as-note-box" id="as-role-prompt" rows="4" spellcheck="false" placeholder="e.g. Read the diff before you answer, and never approve your own work."${off}>${esc(values.prompt)}</textarea>
      </div>
      <div class="as-group">
        <h4>The charter</h4>
        <p class="as-help">The charter is the long tier, sent in full on the first turn, whenever it changes, and every twentieth turn.</p>
        <div class="as-charter-meta">
          <span class="as-hint${over ? " is-bad" : ""}" data-as-rolesize>${values.text.length}/${cap} chars${over ? ` — ${values.text.length - cap} over the cap, Save is refused` : pct >= 90 ? ` (${pct}%)` : ""}</span>
          <span class="as-hint" data-as-roleholds>${esc(roleHoldsLabel())}</span>
        </div>
        <textarea class="as-note-box as-charter-box" id="as-role-text" rows="14" spellcheck="false" placeholder="${loading ? "reading the role's charter…" : ""}"${off}>${esc(values.text)}</textarea>
        ${over ? `<div class="as-ask is-bad" id="as-role-cap" role="status"><b>${values.text.length.toLocaleString()} characters</b> — ${(values.text.length - cap).toLocaleString()} over the ${cap.toLocaleString()}-character cap. The panel refuses a save this size: prune the oldest changelog entries, then save.</div>` : ""}
      </div>
      ${ask}
      <div class="as-actions" data-as-roleactions>
        <button id="btn-as-role" type="button" class="primary"${doc && !over ? "" : " disabled"}>Save</button>
        <button id="btn-as-role-newrole" type="button" title="create a new role as a copy of this one, and open it here to rename">Create role</button>
        <button id="btn-as-new-assistant" type="button" title="make a new assistant that runs this role">New assistant from this role</button>
        <span class="as-hint" data-as-rolesave>${esc(roleSaveSentence())}</span>
        <span class="as-err" id="as-role-err">${esc(roleErr)}</span>
      </div>`;
  }

  // The charter cap, the provenance line and Save, repainted IN PLACE as the reader types. Not a full render: that
  // would rebuild a 20 KB textarea and take the caret with it.
  function paintRoleBox() {
    const doc = roleLoadedFor();
    if (!doc) return;
    const v = roleForm();
    const cap = Number(doc.cap) || 0;
    const over = cap > 0 && v.text.length > cap;
    const sizeEl = document.querySelector("#as-role [data-as-rolesize]");
    if (sizeEl) {
      sizeEl.textContent = `${v.text.length}/${cap} chars${over ? ` — ${v.text.length - cap} over the cap, Save is refused` : ""}`;
      sizeEl.classList.toggle("is-bad", over);
    }
    const holdEl = document.querySelector("#as-role [data-as-roleholds]");
    if (holdEl) holdEl.textContent = roleHoldsLabel();
    const saveHint = document.querySelector("#as-role [data-as-rolesave]");
    if (saveHint) saveHint.textContent = roleSaveSentence();
    const save = as$("btn-as-role");
    if (save) save.disabled = !doc || over;
    // The warning sits between the box and the buttons, so it is seen before the press it is about. It is created
    // once and removed when the text is pruned back under the cap.
    let warn = as$("as-role-cap");
    if (over && !warn) {
      warn = document.createElement("div");
      warn.className = "as-ask is-bad";
      warn.id = "as-role-cap";
      warn.setAttribute("role", "status");
      as$("as-role-text")?.insertAdjacentElement("afterend", warn);
    }
    if (warn && over) {
      warn.textContent = `${v.text.length.toLocaleString()} characters — ${(v.text.length - cap).toLocaleString()} over the ${cap.toLocaleString()}-character cap. The panel refuses a save this size: prune the oldest changelog entries, then save.`;
    } else if (warn) {
      warn.remove();
    }
  }

  // The boxes ARE the draft. Kept outside the DOM because the pane is rebuilt from state: a repaint has to paint the
  // reader's words back, never the text the last read landed.
  function noteRoleInput() {
    const doc = roleLoadedFor();
    if (!doc) return;
    const v = roleForm();
    roleDraft = v.name === doc.name && v.description === doc.description && v.prompt === doc.prompt && v.text === doc.text ? null : v;
    paintRoleBox();
  }

  // ---- end the role editor ---------------------------------------------------------------------------------------

  // ---- the initiatives tab ---------------------------------------------------------------------------------------
  // THE PANEL'S MAP OF THE BIG PIECES OF WORK. An initiative is a title, a description and the worktrees behind it,
  // and this pane is the whole of it: the read comes from GET /api/initiatives, the words are written straight back,
  // and a membership change is the ONE thing that leaves a question in the dock instead of happening here.
  //
  // WHY THE PANE KEEPS A DOCUMENT OF ITS OWN. The snapshot carries the membership (each row's `initiatives`) but not
  // the title, the description, the projects' names or the assistants' counts - and those are the tab. One small read
  // on demand is cheaper than growing the snapshot every project table already polls, and the read is re-taken after
  // every write and every answer to a move question, so the pane is never showing a map the server has moved on from.
  //
  // FOLDS ARE MODULE STATE, NOT DOM STATE. Every snapshot repaints this pane from `state.assistant`; a fold kept only
  // on the <details> element would pop open again on the next job event. The books below are read back by the
  // painter, so a project stays folded, an assistant list stays folded, one assistant's tasks stay open and a
  // half-typed title stays typed.
  const initFolds = new Set(); // `${initiativeId}::${projectName}` - projects are folded until the reader opens one
  const initAssistOpen = new Set(); // initiative ids whose assistant rows are unfolded
  // ONE FOLD PER ASSISTANT PER INITIATIVE, keyed `${initiativeId}::${assistantId}` (public/core/initiative-fold.js
  // `taskFoldKey`). It is the reader's own state, so it survives every repaint of the pane - a snapshot every couple
  // of seconds must not shut the list a reader is reading - and two assistants under one initiative fold apart.
  const initTaskOpen = new Set();
  // THE CARD NODES already drawn, keyed by the fold and then by task id, each carrying the signature of the row it was
  // drawn for: a card whose row has not moved is kept as the same element, and only a row whose state, title, thread,
  // clock or run changed is redrawn. The card's MARKUP is never written here - public/queue-cards.js's taskCardHtml
  // draws it, in compact mode, and this map only decides whether the node it drew last pass can stand.
  const initTaskNodes = new Map();
  // HOW MANY CARDS the reader has asked for, per fold: the fold opens at public/core/initiative-fold.js's
  // TASK_CARD_FIRST and one "show more" adds TASK_CARD_MORE. Module state, so the poll that repaints this pane cannot
  // shut a list the reader opened, and two assistants under one initiative grow apart.
  const initTaskShown = new Map();
  // ONE OPEN STATE PER INITIATIVE, in two books because the card and its description fold separately: `initOpen`
  // holds the initiatives the reader has unfolded (every card starts as a title card: a title, a two-line preview
  // and the counts), and `initDescMore` holds the ones whose description the reader has unfolded FROM the clamp its
  // open card draws (row 295, ask 2: an expanded card shows three lines and a show more control beside the label, and
  // this book is the reader's own "show less" press). Absent is the default in each, so neither book has to grow an
  // entry for a card nobody touched; both live as long as this tab does, which is what "remembered while the tab is
  // open" means and why a reload starts clamped again.
  const initOpen = new Set();
  const initDescMore = new Set();
  // THE READER'S THEME COLOUR PER INITIATIVE, in its own key and its own map: a card is a card, not a project box,
  // and an initiative id must never collide with a project name in one store. The RULE is the projects' own -
  // public/core/theme-hue.js, which app.js's three project-hue functions delegate to as well - so the chooser, the
  // 45-degree re-roll and the tab-only fallback when the browser refuses a write are the same code, not a second
  // copy of it. `wm.initiativeHues` holds name -> hue, exactly as `wm.projectHues` does.
  const INIT_HUE_KEY = "wm.initiativeHues";
  const initHues = wtThemeHue.load(INIT_HUE_KEY);
  function initHueSave() {
    wtThemeHue.save(INIT_HUE_KEY, initHues);
  }
  function initHueRoll(id) {
    return wtThemeHue.roll(initHues, INIT_HUE_KEY, id);
  }
  // The card that is on screen right now, painted in its hue (or taken out of it). The painter carries the same
  // class and the same variable, so this only has to touch what is already drawn - a colour is not a reason to
  // rebuild the ledger and lose the reader's place.
  function paintInitHue(id) {
    const card = document.querySelector(`#as-initiatives [data-init-card="${CSS.escape(String(id))}"]`);
    const hue = initHues.get(String(id));
    if (!card) return;
    card.classList.toggle("has-init-hue", hue != null);
    if (hue != null) card.style.setProperty("--init-hue", String(hue));
    else card.style.removeProperty("--init-hue");
  }
  // The words the banner names a colour by: the title on the card, which is what the reader pressed, and the id only
  // as a last resort (a card that has just been rebuilt by a poll mid-press).
  function initTitleOf(id) {
    const card = document.querySelector(`#as-initiatives [data-init-card="${CSS.escape(String(id))}"]`);
    return String(card?.querySelector(".init-title")?.textContent || "").trim() || String(id);
  }
  // The initiatives whose history is unfolded. Folded by default: the history is the evidence behind a removal, not
  // the first thing a card should spend its height on, and a card opened to read a title should not arrive with forty
  // lines of who did what.
  const initHistoryOpen = new Set();
  const initNotes = new Map(); // initiative id (or "new") -> { text, bad, requestId } - what the last write answered
  // A HARD REFRESH PAINTS THE MAP BEFORE THE READ ANSWERS. The read is a whole-store join and can take seconds while the
  // panel walks the fleet (34.7s measured 2026-11-23 during a boot, for a 122 KB document); the tab used to sit empty
  // until it returned, and a 12s timeout left it saying the panel was restarting. The last document is kept in
  // localStorage, so the first paint draws the map and the read only refreshes it - the age line says how old it is, so
  // a cached paint is never passed off as a fresh one.
  const INIT_CACHE_KEY = "wm.initiativesDoc";
  function initCacheRead() {
    try {
      const raw = JSON.parse(localStorage.getItem(INIT_CACHE_KEY) || "null");
      if (raw && raw.doc && Array.isArray(raw.doc.initiatives)) return raw;
    } catch {
      /* a corrupt cache is no cache */
    }
    return null;
  }
  function initCacheWrite(doc) {
    try {
      localStorage.setItem(INIT_CACHE_KEY, JSON.stringify({ at: Date.now(), doc }));
    } catch {
      /* a full quota costs the cache, never the read */
    }
  }
  const initCached = initCacheRead();
  let initDoc = initCached ? initCached.doc : null; // the last document this pane read (or the cached one, before the read)
  let initReadAt = initCached ? Number(initCached.at) || 0 : 0; // when, for the freshness gap below
  let initLoading = false;
  let initErr = "";
  let initSeq = 0;
  let initNewOpen = false; // the create form
  let initAboutOpen = false; // the About fold: the one explanatory paragraph, kept word for word behind one control
  // THE DENSITY IS THE READER'S, NOT A CONSTANT (round B 3.4). The token layer has two settings and this is the only
  // state behind the choice; it is remembered on this machine, because a reader who wants the tighter rail wants it
  // on the next reload too. It is a look setting only - no colour, type size or state role moves.
  let initDense = (() => {
    try {
      return localStorage.getItem("wm.initDensity") === "compact";
    } catch {
      return false;
    }
  })();
  let initEditId = ""; // the initiative whose words are in the edit form
  let initAddId = ""; // the initiative whose "add a worktree" picker is open
  // WHICH LIST THE TAB DRAWS (row 297): the active map, or the initiatives that were archived. Module state, so a poll
  // or a repaint leaves the reader where they were, and a reload starts on the active list.
  let initView = "active";
  // THE ARCHIVED VIEW'S SEARCH WORDS. One string over titles AND descriptions; the filter itself is
  // initArchivedMatches, and the box is drawn only in the archived view.
  let initSearch = "";
  // THE ACTIVE LIST'S SEARCH WORDS (row 890). One field over the card's title, description and tag words, using the
  // Links tab's own matcher (public/core/link-search.js). It is a VIEW over the list, not a move: the cards keep
  // their stored order and the arrows keep reading the server's `position` against the whole active list, so a card
  // the search hides is still a place a move can land on.
  //
  // THE URL CARRIES THE COMPOSED NARROWING (queue row 1580). The tag filter is saved in the query (`initTags`), so the
  // search is saved beside it as `initFind`: a reader who types a word AND presses a tag has one address that lands on
  // the same rows, and clearing one control leaves the other in both the page and the URL.
  let initQuery = (() => {
    try {
      return new URLSearchParams(location.search).get("initFind") || "";
    } catch {
      return "";
    }
  })();
  // THE CTRL+I ASK (row 973). A chord pressed before this tab has ever read the store draws "reading the
  // initiatives…" and has nothing to focus, so the ask is parked here and the render that draws [data-init-find]
  // lands it - the same shape as initLandId's card landing below, with the same expiry, so a read that arrives long
  // after the press may not steal the caret from a reader who has moved on.
  let initFindPending = false;
  let initFindAt = 0;
  const INIT_FIND_MS = 20_000;
  // WHICH PAGE OF CARDS IS ON SCREEN (row 888). Ten cards a page, over the list the pane is DRAWING - the search and
  // the tag filter have already narrowed it (public/core/initiative-pages.js), so a filtered set pages its own results.
  // The number is clamped on every paint, reset to page one when the narrowing changes, and moved with a reorder to
  // the page the card landed on, so the reader never reads a page the list does not have.
  let initPage = 1;
  // The next paint scrolls the pane to the pager it drew: a page press is a jump to a new first card, and the scroll
  // anchor captured before the repaint names a card that is no longer on screen.
  let initPageJump = false;
  // ---- the tag filter (the row at the top of the pane) ------------------------------------------------------------
  // EVERY TAG IS PRESSED AT DEFAULT, which is exactly why the default is NOT a Set holding every id: `null` means
  // "all of them", so a tag created a minute later is pressed too without anyone adding it. A Set holds the reader's
  // own selection once they have pressed something, and an empty Set (every tag unpressed) is NO FILTER rather than
  // an empty board - see wtInitiativeFold.tagFilterMatch.
  // THE STATE IS SAVED TWICE, like the float's own view: the URL query (`initTags=…&initTagMode=all`) so a reload and
  // a pasted link land on the same filtered board, and localStorage so the filter survives a navigation that dropped
  // the query. The URL wins when it carries `initTags`; otherwise the stored record is read. Nothing is written to the
  // URL until the reader presses something - a boot that rewrote their address bar would be the pane editing the page.
  const INIT_TAG_FILTER_KEY = "wm.initiativeTagFilter";
  const INIT_TAG_START = (() => {
    const fromUrl = wtInitiativeFold.tagFilterFromUrl(location.search);
    if (fromUrl) return { tags: new Set(fromUrl.tags), mode: fromUrl.mode };
    try {
      const raw = JSON.parse(localStorage.getItem(INIT_TAG_FILTER_KEY) || "null");
      if (raw && raw.all === true) return { tags: null, mode: raw.mode === "all" ? "all" : "any" };
      if (raw && Array.isArray(raw.tags)) return { tags: new Set(raw.tags.map(String)), mode: raw.mode === "all" ? "all" : "any" };
    } catch {
      /* a browser with storage off still filters; it just forgets */
    }
    return { tags: null, mode: "any" };
  })();
  let initTagSel = INIT_TAG_START.tags; // null = every tag pressed
  let initTagMode = INIT_TAG_START.mode; // "any" | "all"
  // The +N chip's open state, one entry per initiative: the rest of that card's tags are listed under its facts row
  // only while the reader has asked for them, and the book survives every repaint for the reason the other folds do.
  const initTagsMore = new Set();
  // The registry editor: whether it is unfolded, the one rename draft that is open (tag id -> fields), the create
  // form's draft, and the sentence the last write answered (per tag, `new` for the form). Drafts live here rather
  // than in the DOM because a snapshot repaints the pane under the caret.
  let initTagMgrOpen = false;
  let initTagDraft = { ident: "", name: "", description: "", color: "" };
  const initTagEdit = new Map();
  const initTagStatus = new Map();
  const initTagBusy = new Set(); // tag ids with a write in flight, so a double press is one write
  // The markup the pane is showing. It is the whole of what this renderer draws, so a pass that produces the same
  // string has nothing to write: the DOM on screen is already that markup, and rewriting it would only cost the
  // reader their scroll anchor, their selection and the task-fold nodes the pass reconciles (public/assistant.js,
  // renderAssistantInitiatives).
  let initMarkup = "";
  let initDraft = { newTitle: "", newDesc: "", editTitle: "", editDesc: "", addTree: "" };
  // THE WAVE DRAFT, one at a time: the open Add/Edit form on one initiative, kept here rather than in the DOM because
  // every snapshot repaints the card under the caret. `base` is the record's own gates when editing, so a gate that
  // carries parameters (a branch, an argv) is sent back UNCHANGED when the reader did not pick a different check.
  let waveForm = null;
  // A read is not worth repeating on every 2 s snapshot, but it must not be stale either: four seconds is shorter
  // than the time it takes to open the tab, read a card and press Edit.
  const INIT_READ_GAP_MS = 4000;
  // A READ THAT KEEPS FAILING WAITS LONGER EACH TIME. The stale read is re-armed from this pane's own render and from
  // the timer below, and neither used to look at whether the last read FAILED: `initReadAt` never moves on a failure,
  // so every render found the document older than the gap and started another read, and that read's own repaint
  // started the next one. Measured on the base with the read forced to fail: 114 GET /api/initiatives inside one
  // sample window. A failing read is the one path that never gets the fast answer, so it gets the pane's patience
  // instead: the first retry waits twice the healthy gap, every further failure doubles the wait, and the ceiling is
  // one request a minute. THE HEALTHY PATH IS UNTOUCHED - `INIT_READ_GAP_MS` is still the only cadence a working
  // store sees - and a read that answers clears the count and the wait in the same breath, so a recovery is not slow
  // for the rest of the session.
  const INIT_BACKOFF_BASE_MS = 8000; // the wait after the FIRST failure
  const INIT_BACKOFF_CAP_MS = 60000; // the ceiling: a broken store costs one request a minute
  let initFailCount = 0; // consecutive failed reads; 0 while the store answers
  let initRetryAt = 0; // no automatic read before this instant (0 = not backing off)
  let initRetryWaitMs = 0; // the wait the last failure scheduled, drawn in the reason line
  const initKey = (p) => normPath(p).toLowerCase();
  const initById = (id) => (initDoc?.initiatives || []).find((i) => i.id === id) || null;
  const initBlocked = () => Boolean(initDoc && initDoc.readable === false);

  // 8 s, 16 s, 32 s, 60 s, 60 s… - the doubling lib/held-replies.js uses, with this pane's own ceiling.
  function initBackoffMs(n) {
    return Math.min(INIT_BACKOFF_CAP_MS, INIT_BACKOFF_BASE_MS * 2 ** Math.max(0, n - 1));
  }
  // Held = the pane is waiting out a failure. The timer and the render both ask this before starting a read, so a
  // broken store is asked once per wait and not once per repaint.
  const initHeld = () => initRetryAt > Date.now();
  // WHY THE PANE IS NOT TRYING RIGHT NOW, drawn beside the failure and nowhere else. Without it `read failed: …` and a
  // pane that then sits still looks like a pane that has given up; the line names the wait and the one control that
  // never waits. It is a sentence about the SCHEDULE, not a countdown: it changes when the wait does, so the pane's
  // markup stands still between attempts and a poll does not rebuild the list under the reader.
  function initRetryReason(control = "Refresh") {
    if (!initRetryWaitMs) return "";
    return ` - retrying in ${Math.round(initRetryWaitMs / 1000)}s; ${control} reads now`;
  }

  function initNoteFor(id) {
    const n = initNotes.get(id);
    if (!n || !n.text) return "";
    // A note that says "answer in the dock" stops being true the moment the question is answered, and leaving it
    // standing would tell the reader to answer a card that is gone. The answered change is in the history by then.
    if (n.requestId && !(assistantStateHome().remoteWrites?.pending || []).some((p) => p.id === n.requestId)) {
      initNotes.delete(id);
      return "";
    }
    return `<div class="as-ask${n.bad ? " is-bad" : ""}" role="status">${esc(n.text)}</div>`;
  }
  function setInitNote(id, text, bad = false, requestId = "") {
    initNotes.set(id, { text: String(text || ""), bad, requestId: String(requestId || "") });
  }

  // `force` is the reader's own press (Refresh, Try again) or a read that follows a write: it never waits, whatever the
  // backoff, and the attempt that comes out of it either clears the backoff (success) or extends it (another failure).
  function loadInitiatives({ force = false } = {}) {
    if (initLoading) return Promise.resolve();
    // THE BACKOFF GATE. An automatic read inside the wait does not go out at all, so a render every couple of seconds
    // costs a comparison rather than a request against a store that is already failing.
    if (!force && initHeld()) return Promise.resolve();
    initLoading = true;
    const seq = ++initSeq;
    return apiFetch("/api/initiatives", {}, { timeoutMs: 12000 })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        if (seq !== initSeq) return;
        initDoc = d;
        initReadAt = Date.now();
        initErr = "";
        // A GOOD READ CLEARS THE BACKOFF: the store answers again, so the pane goes back to the healthy gap at once
        // instead of staying slow for the rest of the session, and the reason line goes with the wait.
        initFailCount = 0;
        initRetryAt = 0;
        initRetryWaitMs = 0;
        initCacheWrite(d);
      })
      .catch((err) => {
        if (seq !== initSeq) return;
        // A failed read says so and keeps the last document on screen: the tab is the only place the map exists, so
        // blanking it on one bad poll would look like the work was deleted.
        initErr = String((err && err.message) || err);
        // …and it earns the pane a wait before the next attempt, doubling from the first failure to the ceiling.
        initFailCount += 1;
        initRetryWaitMs = initBackoffMs(initFailCount);
        initRetryAt = Date.now() + initRetryWaitMs;
      })
      .finally(() => {
        if (seq !== initSeq) return;
        initLoading = false;
        // Not forced: a read that lands while the reader is typing must leave the box alone, and the words are in the
        // drafts, so the next paint (any snapshot) carries them back.
        if (assistantStateHome().assistantView.assistant === "initiatives") renderAssistantInitiatives();
      });
  }

  // Every write goes through here: one POST, the server's own sentence on a refusal (a 409 carries the store's
  // unreadable reason verbatim), and the tab repainted from the answer when the answer is the whole document.
  async function initPost(route, body) {
    const r = await apiFetch(route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, { timeoutMs: 12000 });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || `HTTP ${r.status}`), { data: d, status: r.status });
    return d;
  }
  // The read a write hands back (create and edit both return the whole document) is adopted as-is: a second read
  // would be a round trip for a fact the write already answered.
  function adoptInitiatives(d) {
    if (!d || !Array.isArray(d.initiatives)) return;
    initDoc = { ...d, at: d.at || new Date().toISOString() };
    initReadAt = Date.now();
    initErr = "";
    // The write's own document is the store answering, so it clears the read's backoff the same way a good read does.
    initFailCount = 0;
    initRetryAt = 0;
    initRetryWaitMs = 0;
    initCacheWrite(initDoc);
  }

  // A PROJECT'S TREES, unfolded. Each row is a LINK to the board (the row itself, scrolled to and flashed) and one
  // Remove control that asks. A tree the board no longer carries is drawn dimmed rather than dropped: the initiative
  // still counts it, and this is the one place the reader can take it out.
  //
  // THE BRANCH is drawn by public/core/branch-link.js, the SAME renderer the chart's branch cell calls: a link to the
  // branch's page on the remote when the server resolved one for this tree, and the branch name as plain text when
  // it did not (no dead link). The route hands the tree the row's own `branchUrl`/`branchWhy`/`branchLinkFrom`, so
  // this pane holds no URL policy of its own. The link is an `<a>`, which the initiative press rule answers as
  // "self" (public/core/initiative-fold.js): following it changes nothing about the card's open state.
  function initTreeRowHtml(init, project, tree) {
    const name = String(tree.name || tree.path);
    const branch = String(tree.branch || "");
    // Who attached it, and when, is drawn on the Remove control: the `own` tier relaxes the question for a tree the
    // reader put here himself, so the actor has to be readable before the press, not only in the history fold.
    const attachedWho = String(tree.attachedBy || "");
    const attachedWhen = tree.attachedAt ? `${relTime(tree.attachedAt)} ago` : "";
    const attachedNote = attachedWho || attachedWhen
      ? ` - ${attachedWho === "reader" || !attachedWho ? "you" : attachedWho} attached it${attachedWhen ? ` ${attachedWhen}` : ""}`
      : " - no record of who attached it, so every tier that asks about removals asks";
    const link = tree.missing
      ? `<span class="init-tree-name is-missing" title="this path is no longer a worktree on the board - the initiative still counts it, and Remove takes it out">${esc(name)}</span>`
      : `<a href="#" class="init-tree-name" data-init-open="${esc(project)}|${esc(tree.path)}" title="open this worktree's row on the chart: its project unfolds, the window scrolls to it and the row flashes">${esc(name)}</a>`;
    return `<div class="init-tree" data-init-tree-row="${esc(tree.path)}">
      <div class="init-tree-main">
        ${link}
        <button type="button" class="init-mini init-detach" data-init-move="${esc(init.id)}|remove|${esc(tree.path)}"${initBlocked() ? " disabled" : ""} aria-label="remove ${esc(name)} from this initiative" title="take this worktree out of the initiative${esc(attachedNote)} - your tier decides whether that asks, and nothing changes until you answer if it does">Remove</button>
      </div>
      ${branch ? `<div class="init-tree-branch">${wtBranchLink.branchNameHtml({ branch, url: tree.branchUrl, linkFrom: tree.branchLinkFrom, why: tree.branchWhy, fallback: "the branch this worktree is on", linkClass: "chip init-branch mono init-branch-link", plainClass: "chip init-branch mono" })}</div>` : ""}
    </div>`;
  }

  // ONE ASSISTANT BESIDE ITS COUNTS, AND THE FOLD THAT OPENS ITS EXACT TASKS.
  // Four chips, in the order a task moves through them - queued, running, completed, parked - and all four always
  // drawn, zeros included: a strip that grew a chip the moment a count stopped being zero would shift the row
  // sideways every time work moved between the states. The fifth state the route counts - ready, work finished and
  // waiting on a reviewer - is the one exception: it is drawn only while it has a count, so a ready-only initiative
  // shows one chip beside its task count of 1 instead of none, and a strip with no ready work keeps its four. The
  // order, the labels, the tones and the zero-marking are one rule in public/core/initiative-fold.js (with a test
  // beside it), so the strip cannot be drawn here with three of the four or with a colour the rest of the panel does
  // not use - and the ready chip's ink is that module's, from the Links classifier's own map.
  // The counts come from the same queue read that feeds every other surface: GET /api/initiatives counts the rows
  // whose state is queued in the same pass it counts the other four.
  //
  // THE FOLD BESIDE THE NAME is a real button with the same chevron the tab's other folds use, and `aria-expanded`
  // says which way it goes. It sits inside the initiative card, so the card's press rule answers it as a control that
  // acts on itself (public/core/initiative-fold.js `press`): opening a list of tasks never folds the initiative out
  // from under the reader. Its open state is kept per initiative AND assistant, in `initTaskOpen`.
  function initAssistantRowHtml(init, a) {
    const c = a.counts || {};
    const running = Number(c.running) || 0;
    const chips = wtInitiativeFold
      .countChips(c)
      .map((chip) => `<span class="${chip.cls}"${chip.style ? ` style="${esc(chip.style)}"` : ""} title="${esc(chip.title)}">${chip.text}</span>`)
      .join("");
    const who = String(a.name || a.id);
    // THE INITIATIVE, NAMED BY THE TITLE THE CARD SHOWS. The press writes the reader's question with this exact string -
    // the same value the card draws in `.init-title` - and never an id: an id is not what the reader pressed, and a
    // line that named one would be a sentence about the store rather than about the work. Carried on the button so the
    // press reads it from the row it landed on, even though opening the chat repaints this tab away.
    const about = String(init.title || "");
    const key = wtInitiativeFold.taskFoldKey(init.id, a.id);
    const tasksOpen = initTaskOpen.has(key);
    const n = Number(a.tasks) || (Array.isArray(a.taskRows) ? a.taskRows.length : 0);
    return `<div class="init-assist" data-init-assistant-row="${esc(a.id)}">
      <button type="button" class="init-assist-btn" data-init-assistant="${esc(a.id)}" data-init-thread="${esc(a.thread || "")}" data-init-title="${esc(about)}" title="${about ? `open ${esc(who)}'s chat with the question about ${esc(about)} already typed - the caret after it and nothing sent, so your first keystroke continues it` : `open ${esc(who)}'s pane and put the cursor in its chat box - nothing is sent`}">${esc(who)}</button>
      <button type="button" class="init-proj init-assist-fold" data-init-task-fold="${esc(key)}" aria-expanded="${tasksOpen ? "true" : "false"}" aria-label="${esc(`${who}: ${tasksOpen ? "hide" : "show"} the ${n} task${n === 1 ? "" : "s"} on this initiative`)}" title="${tasksOpen ? "fold" : "unfold"} the exact tasks ${esc(who)} is doing on this initiative's worktrees - every queue row on its trees, newest activity first">
        <span class="init-caret">${tasksOpen ? "▾" : "▸"}</span>
        <span class="init-proj-name">tasks</span>
        <span class="chip${n ? "" : " is-zero"}" data-init-task-count>${n}</span>
      </button>
      <span class="as-hint init-assist-when">${running ? "working now" : a.lastAt ? `worked ${esc(relTime(a.lastAt))} ago` : "no stamped work yet"}</span>
      <span class="init-counts">${chips}</span>
      ${tasksOpen ? `<div class="init-tasks" data-init-tasks="${esc(key)}" data-init-task-own="${esc(a.id)}" aria-label="${esc(`the tasks ${who} is doing on this initiative`)}"></div>` : ""}
    </div>`;
  }

  // The task rows for one fold, from the document the pane last read: the initiative's assistant entry by id, so a
  // row the server did not count cannot be drawn and a row it counted cannot be missing. Absent means an empty list,
  // which the painter draws as the honest "nothing is filed here" line rather than a blank box.
  function initTaskRowsFor(key) {
    const at = String(key || "").indexOf("::");
    if (at < 0) return [];
    const init = initById(String(key).slice(0, at));
    const aid = String(key).slice(at + 2);
    const a = (init?.assistants || []).find((x) => x.id === aid) || null;
    return a && Array.isArray(a.taskRows) ? a.taskRows : [];
  }

  // What one card was drawn FROM, as one string: the five fields a compact card shows. A row that moved in any of them
  // is redrawn, and a row that did not keeps the element already on screen - the pane repaints on every snapshot, and
  // 169 cards rebuilt every few seconds would restart the list under a reader who is reading it.
  function initTaskSig(row) {
    return [row.state, row.title, row.thread, row.at, row.runId].join("|");
  }

  // Copy one freshly drawn compact card onto the element already on screen: its attributes (the state class, the
  // tooltip, the values its press reads) and its contents. The ROOT node is never replaced - it is the press target a
  // reader may have just tabbed onto, and a card that vanished under the caret would take the keyboard's place with it.
  // No card markup is written here: `html` is the renderer's own output, copied onto the node.
  //
  // Attributes are SET, never pruned. The compact mode emits the same set on every draw, so there is nothing stale to
  // remove - and pruning would delete whatever is not the renderer's: a probe a test hung on the node, a class another
  // surface added, the very marker that proves this node is the one that was there before.
  function refreshInitTaskCard(el, html) {
    const made = document.createElement("div");
    made.innerHTML = html;
    const next = made.firstElementChild;
    if (!next) return el;
    for (const attr of [...next.attributes]) el.setAttribute(attr.name, attr.value);
    el.innerHTML = next.innerHTML;
    return el;
  }

  // Reconcile every open fold's cards against this pass's document. THE CARD ITSELF is public/queue-cards.js's
  // taskCardHtml in its compact mode - the queue's own card, with no drag, no edit and no per-row button - so this
  // painter decides three things and nothing else: which rows are drawn (the fold's window, active states first), how
  // many (the reader's own count, six by default), and whether the node drawn last pass can stand (its signature).
  // `appendChild` on a node that is already a child MOVES it, which is how an order change costs a reorder and not a
  // redraw. The "show more" line is the fold's honest count: how many of how many, and what one press adds.
  function paintInitTaskLists(host) {
    if (!host) return;
    for (const box of host.querySelectorAll("[data-init-tasks]")) {
      const key = String(box.dataset.initTasks || "");
      const own = String(box.dataset.initTaskOwn || "");
      const rows = initTaskRowsFor(key);
      const win = wtInitiativeFold.taskCardWindow(rows, initTaskShown.get(key));
      let kept = initTaskNodes.get(key);
      if (!kept) {
        kept = new Map();
        initTaskNodes.set(key, kept);
      }
      const used = new Set();
      for (const row of win.visible) {
        const id = String(row.id ?? "");
        const sig = initTaskSig(row);
        let el = kept.get(id) || null;
        if (!el) {
          const made = document.createElement("div");
          made.innerHTML = taskCardHtml(row, "compact", { own }).trim();
          el = made.firstElementChild;
          if (!el) continue;
          kept.set(id, el);
        } else if (String(el.dataset.initCardSig || "") !== sig) {
          // The row moved, so every word on its card may have moved with it: one more draw from the same renderer,
          // copied onto the node already on screen.
          el = refreshInitTaskCard(el, taskCardHtml(row, "compact", { own }).trim());
        }
        el.dataset.initCardSig = sig;
        used.add(id);
        box.appendChild(el);
      }
      for (const [id, el] of kept) {
        if (used.has(id)) continue;
        el.remove();
        kept.delete(id);
      }
      // The one control under the cards, and the count beside it. It RETIRES when the fold shows everything: with
      // nothing hidden there is no control to draw, rather than a button that costs a line and does nothing.
      let more = box.querySelector(".init-tasks-more");
      if (win.hidden > 0) {
        if (!more) {
          more = document.createElement("div");
          more.className = "init-tasks-more";
          more.innerHTML = `<button type="button" class="init-mini" data-init-tasks-more></button><span class="as-hint" data-init-tasks-left></span>`;
        }
        const btn = more.querySelector("[data-init-tasks-more]");
        const left = more.querySelector("[data-init-tasks-left]");
        if (btn) {
          btn.dataset.initTasksMore = key;
          btn.textContent = `Show ${win.more} more`;
          btn.title = `draw the next ${win.more} card${win.more === 1 ? "" : "s"} - the fold opens at the ${wtInitiativeFold.TASK_CARD_FIRST} rows being acted on, then the most recent finished ones`;
        }
        if (left) left.textContent = `${win.visible.length} of ${win.total} shown - ${win.hidden} not shown`;
        box.appendChild(more);
      } else if (more) {
        more.remove();
      }
      const none = box.querySelector(".init-task-none");
      if (!rows.length) {
        if (!none) {
          const empty = document.createElement("div");
          empty.className = "as-hint init-task-none";
          empty.textContent = "no task is filed on this initiative's worktrees for this assistant right now";
          box.appendChild(empty);
        }
      } else if (none) {
        none.remove();
      }
    }
  }


  // The "add a worktree" picker: every WORKTREE on the board that is not already in this initiative, grouped by
  // project. The list comes from the SAME rows the chart draws, so a tree that exists is offered and a tree that is
  // gone is not; the move itself is a question either way.
  //
  // THE PROJECT'S OWN CHECKOUT IS A ROW, AND IT IS NOT A WORKTREE. The board draws it so the reader can spawn in it
  // and read its branch, and `isProjectRootRow` is the page's one answer to "is this that row". Offering it here put
  // the project PATH on an initiative as if it were a tree, and the card then drew the checkout as a "worktree" named
  // after its own project, on the project's main branch - a tree that was never cut. Measured red by
  // tools/verify-initiatives-tab.mjs: a pick of sso-one parked a question naming the project root instead.
  function initAddFormHtml(init) {
    const mine = new Set((init.projects || []).flatMap((p) => p.trees.map((t) => t.key)));
    // THE READER'S PICK SURVIVES A REPAINT. This pane rebuilds from a poll whenever its markup changes, and a rebuilt
    // <select> has no selection of its own: a pick made a moment earlier silently fell back to the first option, and
    // the press that followed asked about the wrong tree. `initDraft.addTree` already records the pick (this form's
    // own change handler), so the option it names is drawn selected here.
    const pickedKey = initDraft.addTree ? initKey(initDraft.addTree) : "";
    const rooted = (row) => typeof isProjectRootRow === "function" && isProjectRootRow(row);
    const byProject = new Map();
    for (const row of assistantStateHome().rows.values()) {
      if (rooted(row)) continue;
      const key = initKey(row.path);
      if (mine.has(key)) continue;
      if (!byProject.has(row.project)) byProject.set(row.project, []);
      byProject.get(row.project).push(row);
    }
    const groups = [...byProject.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(
        ([name, rows]) =>
          `<optgroup label="${esc(name)}">${rows
            .slice()
            .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")))
            .map((r) => `<option value="${esc(r.path)}" data-project="${esc(name)}"${pickedKey && initKey(r.path) === pickedKey ? " selected" : ""}>${esc(r.name || r.path)}</option>`)
            .join("")}</optgroup>`,
      )
      .join("");
    const none = groups ? "" : `<option value="">every worktree on the board is already here</option>`;
    // The button says what the press will do, because the level decides that and only the level: attaching asks only
    // at "ask me for everything", so at the other three the word "Ask" would promise a question that never comes.
    const asksAttach = String((initDoc.tier && initDoc.tier.id) || "all") === "all";
    return `<div class="init-form init-addform" data-init-addform="${esc(init.id)}">
      <label class="as-role-caption" for="as-init-add-${esc(init.id)}">worktree</label>
      <select id="as-init-add-${esc(init.id)}" data-init-field="addTree"${groups ? "" : " disabled"}>${none}${groups}</select>
      <div class="as-actions">
        <button type="button" class="primary" data-init-move="${esc(init.id)}|add|"${groups ? "" : " disabled"}>${asksAttach ? "Ask to add" : "Attach"}</button>
        <button type="button" data-init-cancel="add">Cancel</button>
        <span class="as-hint">${asksAttach ? "the question names the tree and the initiative" : "this level attaches at once, and the history records who and when"}</span>
      </div>
    </div>`;
  }

  // ---- the description's two-line preview, measured --------------------------------------------------------------
  // A DESCRIPTION FOLDS TO THE FIRST TWO LINES THE CARD ACTUALLY DRAWS. Which character that is, is a fact only the
  // browser has: `.init-desc` is pre-wrap prose at the rail's own 11.5px, so the break moves with the rail's width,
  // the zoom and the font. A character budget would be right at one width and wrong at the next. So the whole
  // description is painted and then cut, in the same task, before a frame of it is drawn: the two lines are
  // measured with a Range over its text node, the cut is backed up to a whole word (public/core/initiative-fold.js
  // `cut`, with a test), and the three dots are placed after the text they end.
  //
  // WHY NO RESTORE MACHINERY. A repaint rebuilds this pane from the store, so a folded body is always a NEW node
  // holding the whole description: nothing has to be put back. The one case that is not a new node is a rail dragged
  // to another width while the pane stands still, and that is what the width observer below re-cuts from the text
  // this pass remembers.
  let descCtx = null;
  const descFull = new WeakMap(); // a folded body -> the whole description it was drawn from, for a re-cut at a new width
  // The host whose clamp pass is waiting for its next frame, so a pane with no layout is measured once when it gets
  // one instead of on every repaint (see paintInitDescriptions).
  const descMeasuredFrame = new WeakSet();

  function initDotsWidth(el) {
    if (!descCtx && typeof document !== "undefined" && document.createElement) descCtx = document.createElement("canvas").getContext("2d");
    if (!descCtx) return 0;
    const cs = getComputedStyle(el);
    descCtx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    return descCtx.measureText(wtInitiativeFold.DOTS).width;
  }

  // The last character that renders inside `lines` line boxes of this element, backed off until the dots fit after it
  // on the same row (three dots that did not fit would be clipped, or wrapped onto a third line of their own).
  function initDescCutAt(el, lines) {
    const node = el.firstChild;
    if (!node || node.nodeType !== 3 || !node.data) return 0;
    const cs = getComputedStyle(el);
    const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.45 || 0;
    const box = el.getBoundingClientRect();
    const limitY = box.top + (parseFloat(cs.paddingTop) || 0) + lineHeight * lines;
    const maxX = box.left + el.clientWidth - (parseFloat(cs.paddingRight) || 0) - (parseFloat(cs.borderRightWidth) || 0);
    const dots = initDotsWidth(el);
    const range = document.createRange();
    const at = (i) => {
      range.setStart(node, Math.max(0, i - 1));
      range.setEnd(node, i);
      return range.getBoundingClientRect();
    };
    // Text flows down, so a character's bottom only grows with its offset: the last one inside the two line boxes is
    // one binary search, not a walk over 2000 characters.
    let lo = 0;
    let hi = node.data.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (at(mid).bottom <= limitY + 0.5) lo = mid;
      else hi = mid - 1;
    }
    while (lo > 0 && at(lo).right + dots > maxX) lo -= 1;
    return lo;
  }

  // One body, whole or folded, from its own full text. Idempotent in both directions: a body being re-measured is
  // measured on the whole description, never on what the last cut left on screen.
  function paintInitDescription(el, full) {
    const text = String(full == null ? "" : full);
    if (!el) return;
    descFull.set(el, text);
    el.textContent = text;
    const cs = getComputedStyle(el);
    const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.45 || 0;
    // A body with no layout (a pane that is not on screen) cannot be measured: it stays whole, and the next paint
    // - which a tab switch is - measures it.
    if (!lineHeight || !el.getClientRects().length) return;
    if (el.scrollHeight <= lineHeight * wtInitiativeFold.PREVIEW_LINES + 1) return; // fits its two lines: no dots
    const cut = wtInitiativeFold.cut(text, initDescCutAt(el, wtInitiativeFold.PREVIEW_LINES));
    if (!cut.truncated) return;
    el.textContent = cut.text;
    const dots = document.createElement("span");
    dots.className = "init-dots";
    dots.textContent = wtInitiativeFold.DOTS;
    el.appendChild(dots);
  }

  function paintInitDescriptions(host) {
    if (!host) return;
    for (const el of host.querySelectorAll("[data-init-desc-cut]")) paintInitDescription(el, descFull.has(el) ? descFull.get(el) : el.textContent);
    let unlaid = false;
    for (const row of host.querySelectorAll("[data-init-desc-row]")) {
      if (paintInitDescClamp(row) === false) unlaid = true;
    }
    // A PANE THAT IS NOT ON SCREEN CANNOT BE MEASURED, and "show more" is drawn only when the text really overflows:
    // guessing either way would be a control that lies. One frame later - the tab switch has already taken the pane's
    // `hidden` class off by then - the same pass runs again against a real layout. The book keeps it to one frame per
    // host, so a pane that never gets a layout costs one callback, not a loop.
    if (unlaid && !descMeasuredFrame.has(host) && typeof requestAnimationFrame === "function") {
      descMeasuredFrame.add(host);
      requestAnimationFrame(() => {
        descMeasuredFrame.delete(host);
        if (host.isConnected) paintInitDescriptions(host);
      });
    }
  }

  // THE CLAMP'S ONE DECISION (row 295, ask 2): is the control drawn at all? The body is drawn clamped by CSS with the
  // WHOLE text in it, so this is a measurement rather than a cut - the clamp is lifted for the length of one read,
  // which is the natural height, and put straight back, in the same task and before a frame is drawn. Returns false
  // when the body has no layout yet (the caller then retries next frame).
  function paintInitDescClamp(row) {
    const body = row.querySelector("[data-init-desc-body]");
    const more = row.querySelector("[data-init-desc-more]");
    if (!body || !more) return true;
    // A body the reader unfolded is whole: there is nothing to measure, and the control's job is now "show less".
    if (!body.classList.contains("is-clamped")) {
      more.hidden = false;
      return true;
    }
    if (!body.getClientRects().length) return false;
    body.classList.remove("is-clamped");
    const natural = body.scrollHeight;
    body.classList.add("is-clamped");
    more.hidden = natural <= body.clientHeight + 1;
    return true;
  }

  // ---- THE NOTE LOG (row 320) ----------------------------------------------------------------------------------
  // The MODEL is lib/initiatives.js's and this half adds no field to it. A note arrives as
  // { id, at, by, kind, text, url?, host?, label?, editedAt?, editedBy? }, the read answers them NEWEST FIRST with a
  // noteCount, a note whose whole text is one URL is kind "link" with `host` already computed (jira / bitbucket /
  // github / other), a duplicate URL is already one row, and every cap in `caps` REFUSES rather than clips. So this
  // painter guesses nothing: the host on a chip is the server's field (a wiki page whose path says "jira" is still
  // "other"), the author is the note's own `by`, and an over-cap write is drawn with the server's sentence instead of
  // being trimmed to fit. What is drawn is the list, a box to write in, Edit and Delete per row, a chip for a link, a
  // count, and an empty state that says what belongs there.
  const initNoteDraft = new Map(); // initiative id -> { text, label } - the write box, held outside the DOM
  const initNoteEdit = new Map(); // initiative id -> { noteId, text, label } - the one note being amended
  const initNoteStatus = new Map(); // initiative id -> { text, bad } - what the last note write answered
  const initNoteBusy = new Set(); // initiative ids with a note write in flight, so a double press is one write
  // THE NOTES FOLD, per initiative, and it starts FOLDED. This is an OPEN set: a card first painted draws the head
  // with its count and nothing else, and a press unfolds the log and remembers that per initiative. Module state
  // rather than the element's own, for the reason every fold beside it is module state - the pane repaints from a
  // snapshot every few seconds, and a fold that lived on the <section> would pop open on the next one.
  // A note arriving while the log is folded is just a bigger count: nothing here is written by the write paths.
  const initNotesOpen = new Set(); // initiative ids whose notes the reader has unfolded - folded until then
  let initNoteArm = ""; // the note id whose Delete has been pressed once and waits for the second

  // The four host names the store can carry, as words: the chip says which reference system a link belongs to, and
  // "other" is drawn as what it is rather than borrowed from one of the three.
  const NOTE_HOST_WORDS = { jira: "Jira", bitbucket: "Bitbucket", github: "GitHub", other: "link" };
  const noteHostWord = (host) => NOTE_HOST_WORDS[String(host || "other")] || NOTE_HOST_WORDS.other;
  // Who wrote a line, as the card can name them: "you" for the reader, and an assistant's NAME when the card already
  // carries that assistant (its worktrees), else its id. A note from an assistant this card has no row for is still
  // attributed - by its id - because an entry nobody can attribute is not memory.
  function noteWho(init, by) {
    const id = String(by || "reader");
    if (id === "reader") return { id, name: "you", assistant: false };
    const row = (Array.isArray(init?.assistants) ? init.assistants : []).find((a) => String(a.id) === id);
    return { id, name: String(row?.name || id), assistant: true };
  }
  // A link's own words: the label the reader gave it, and when they gave none the URL itself cut to what names it.
  // Never a guessed title - the store has none, and inventing one would be the page disagreeing with the log.
  function noteLinkWords(note) {
    const label = String(note?.label || "").trim();
    if (label) return label;
    const url = String(note?.url || note?.text || "");
    try {
      const u = new URL(url);
      const last = u.pathname.split("/").filter(Boolean).pop() || "";
      return last ? `${u.hostname}/${last}` : u.hostname;
    } catch {
      return url;
    }
  }
  // A LINK IS A CHIP, AND IT OPENS IN A NEW TAB. `target="_blank"` with `rel="noopener noreferrer"`: the panel keeps
  // its place, the anchor is a real anchor (middle-click and copy-link work), and the page that opens cannot reach
  // back into the panel's window. The host class is the store's own four names, so the chip's colour is not a guess.
  function noteLinkChipHtml(note) {
    const url = String(note?.url || note?.text || "");
    const host = String(note?.host || "other");
    return `<a class="init-note-chip is-${esc(NOTE_HOST_WORDS[host] ? host : "other")}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(url)} - opens in a new tab"><span class="init-note-host">${esc(noteHostWord(host))}</span><span class="init-note-label">${esc(noteLinkWords(note))}</span><span class="init-note-go" aria-hidden="true">↗</span></a>`;
  }
  function setNoteStatus(id, text, bad = false) {
    if (!text) initNoteStatus.delete(id);
    else initNoteStatus.set(id, { text: String(text), bad });
  }
  // ONE NOTE, as a row of the log: who and when on the head line, the words (or the chip) under it, and the two
  // controls the reader owns beside them. The row being edited becomes the form instead of the text, so the log never
  // shows two versions of the same note at once.
  function initNoteRowHtml(init, note) {
    const who = noteWho(init, note.by);
    const editing = initNoteEdit.get(init.id)?.noteId === String(note.id);
    const armed = initNoteArm === String(note.id);
    const busy = initNoteBusy.has(String(init.id));
    const when = note.at ? `${relTime(note.at)} ago` : "";
    const edited = note.editedAt
      ? `<span class="as-hint init-note-edited" title="edited ${esc(note.editedAt)}">edited ${esc(relTime(note.editedAt))} ago${
          note.editedBy && String(note.editedBy) !== String(note.by) ? ` by ${esc(noteWho(init, note.editedBy).name)}` : ""
        }</span>`
      : "";
    const whenHtml = `<span class="as-hint init-note-when" title="${esc(note.at || "")}">${esc(when || "no time")}</span>`;
    const body = editing
      ? (() => {
          const e = initNoteEdit.get(init.id);
          const labelField =
            String(note.kind) === "link"
              ? `<input type="text" class="init-notefield init-notelabel" data-init-notefield="editLabel" maxlength="${Number(initDoc?.caps?.noteLabel) || 80}" spellcheck="false" placeholder="label for this link (optional)" aria-label="label for this link" value="${esc(e.label)}">`
              : "";
          return `<div class="init-noteedit" data-init-noteform="${esc(init.id)}|${esc(note.id)}">
            <textarea class="init-notebox" data-init-notefield="editText" rows="3" maxlength="${Number(initDoc?.caps?.noteText) || 1000}" spellcheck="false" aria-label="edit this note">${esc(e.text)}</textarea>
            ${labelField}
            <div class="as-actions init-note-write-row">
              <button type="button" class="primary init-mini" data-init-noteeditsave="${esc(init.id)}|${esc(note.id)}"${busy ? " disabled" : ""}>Save note</button>
              <button type="button" class="init-mini" data-init-notecancel="${esc(init.id)}">Cancel</button>
              <span class="as-hint">an edit keeps the author it was written by, and stamps who changed it</span>
            </div>
          </div>`;
        })()
      : String(note.kind) === "link"
        ? noteLinkChipHtml(note)
        : `<p class="init-note-text">${esc(note.text)}</p>`;
    return `<div class="init-note${who.assistant ? " is-assistant" : " is-reader"}" data-init-note="${esc(note.id)}" data-init-note-by="${esc(who.id)}" data-init-note-kind="${esc(String(note.kind || "note"))}">
      <div class="init-note-head">
        <span class="init-note-by" title="${who.assistant ? `${esc(who.name)} logged this from a turn` : "you wrote this"}">${
          who.assistant ? `<span class="init-note-who">${esc(who.name)}</span> logged this` : `<span class="init-note-who">you</span>`
        }</span>
        ${whenHtml}
        ${edited}
      </div>
      ${body}
      ${editing
        ? ""
        : `<div class="init-note-actions">
            <button type="button" class="init-mini init-note-edit" data-init-noteedit="${esc(init.id)}|${esc(note.id)}"${busy ? " disabled" : ""} title="amend this entry's words, or a link's label - the author stamp stays, and an edit adds who changed it">Edit</button>
            <button type="button" class="init-mini init-note-del${armed ? " is-armed" : ""}" data-init-notedel="${esc(init.id)}|${esc(note.id)}"${busy ? " disabled" : ""} title="${armed ? "press again and the line is gone" : "remove this entry from the log - the first press asks, the second deletes"}">${armed ? "Delete for good?" : "Delete"}</button>
          </div>`}
    </div>`;
  }
  // THE SECTION, above the Assistants fold. It is drawn on every open card, because a card with no notes is exactly
  // the card whose reader needs to be told what belongs in one.
  function initNotesSectionHtml(init) {
    const notes = Array.isArray(init.notes) ? init.notes : [];
    const count = Number.isFinite(Number(init.noteCount)) ? Number(init.noteCount) : notes.length;
    const caps = initDoc?.caps || {};
    const capText = Number(caps.noteText) || 1000;
    const capLabel = Number(caps.noteLabel) || 80;
    const capNotes = Number(caps.notes) || 200;
    const blocked = initBlocked();
    const draft = initNoteDraft.get(init.id) || { text: "", label: "" };
    const busy = initNoteBusy.has(String(init.id));
    const status = initNoteStatus.get(init.id);
    const list = notes.length
      ? `<div class="init-notes" data-init-notes-list="${esc(init.id)}">${notes.map((n) => initNoteRowHtml(init, n)).join("")}</div>`
      : `<div class="init-notes-empty" data-init-notes-empty="${esc(init.id)}">
          <b>Nothing remembered here yet</b>
          <span>What belongs in this log: the ticket the work started from, the pull request that ships a slice, the decision that closed a fork, the version it first went out in. A URL pasted on its own becomes a chip you can open.</span>
        </div>`;
    // THE HEAD IS THE CONTROL. A real <button>, so a press, Enter and Space are one press in the browser's own hands
    // rather than three listeners this pane has to keep honest; aria-expanded carries the same answer the body's
    // `hidden` does. The count sits INSIDE the head on purpose: folded, the log is a number the reader can still read
    // without opening it. The body is the list, the write box and the last write's status - everything the fold puts
    // away - and the body's hidden attribute is what the gate measures, not a class the CSS could outvote.
    const notesOpen = initNotesOpen.has(String(init.id));
    const bodyId = `init-notes-body-${String(init.id)}`;
    return `<section class="init-notesfold${notesOpen ? "" : " is-folded"}" data-init-notes="${esc(init.id)}" aria-label="${esc(`notes on ${init.title}`)}">
      <button type="button" class="init-proj init-foldhead init-noteshead" data-init-notes-fold="${esc(init.id)}" aria-expanded="${notesOpen ? "true" : "false"}" aria-controls="${esc(bodyId)}" title="${notesOpen ? "fold the notes - the head keeps the count, and a note that arrives while it is folded only moves the count" : "unfold the notes - the log and the write box come back, and the draft you left is still in it"}">
        <span class="init-caret" aria-hidden="true">${notesOpen ? "▾" : "▸"}</span>
        <span class="init-sechead-name">Notes</span>
        <span class="chip init-notes-count${count ? "" : " is-zero"}" data-init-notes-count="${esc(init.id)}" title="${count} note${count === 1 ? "" : "s"} on this initiative - the log holds ${capNotes}, and a full log refuses rather than dropping the oldest">${count}</span>
        <span class="as-hint init-notes-note">${notesOpen ? "tickets, PRs, decisions, versions" : "folded - press to unfold"}</span>
      </button>
      <div class="init-notesbody" id="${esc(bodyId)}"${notesOpen ? "" : " hidden"}>
        ${list}
        ${status ? `<div class="init-note-status${status.bad ? " is-bad" : ""}" role="status">${esc(status.text)}</div>` : ""}
        <div class="init-notewrite" data-init-noteform="${esc(init.id)}">
          <textarea class="init-notebox" data-init-notefield="text" rows="3" maxlength="${capText}" spellcheck="false" aria-label="${esc(`write a note on ${init.title}`)}" placeholder="Write down what this work should not forget: a decision, a ticket id, a version. A URL on its own becomes a link."${blocked ? " disabled" : ""}>${esc(draft.text)}</textarea>
          <div class="init-note-write-row">
            <input type="text" class="init-notefield init-notelabel" data-init-notefield="label" maxlength="${capLabel}" spellcheck="false" aria-label="label for the link this note holds" placeholder="label for a link (optional)" value="${esc(draft.label)}"${blocked ? " disabled" : ""}>
            <button type="button" class="init-mini primary init-notesave" data-init-notesave="${esc(init.id)}"${blocked || busy ? " disabled" : ""} title="append this to the log - a note is never overwritten, and the whole write is refused if it is over its cap">Save note</button>
            <span class="as-hint init-note-cap" data-init-note-cap>${capText} characters at most - an over-cap note is refused, never trimmed</span>
          </div>
        </div>
      </div>
    </section>`;
  }

  // ---- THE LINKS SECTION (row 742) -------------------------------------------------------------------------------
  // UNDER the note log and folded by default. A link is a reference the card keeps - the ticket the work started from,
  // the pull request that ships a slice, the document that explains it - with a title, a description, an http(s) url
  // and a KIND that is required at creation. THE KIND IS PRE-FILLED, NEVER CHOSEN FOR THE READER: public/core/
  // link-kind.js classifies the url as it is typed, the four chips show the answer, and the person confirms or changes
  // it before the row saves. The store refuses a missing or foreign kind by name, so the pre-fill is a convenience and
  // that refusal is the guard.
  //
  // THE SECTION IS INITIATIVE-ONLY, by construction: the pane draws it from the initiative card, and neither the wave
  // lane nor a queue row has a links list to draw.
  //
  // REORDER BY HAND OR BY KEYBOARD. The grip is the mouse's handle (a real drag, with the row following the pointer's
  // target), and the arrows beside it are the keyboard's - disabled at the two ends, so the first row cannot be moved
  // up and the last cannot be moved down. Both write the SAME list: the whole section, once each, to the reorder
  // route (see initLinksSectionHtml's markup and initLinkReorder).
  const LINK_KIND_FALLBACK = ["ticket", "documentation", "pull request", "unknown"];
  const LINK_KIND_PLURAL = { ticket: "tickets", documentation: "documentation", "pull request": "pull requests", unknown: "unknown" };
  const initLinksOpen = new Set(); // initiative ids whose Links section the reader has unfolded - folded until then
  const initLinkDraft = new Map(); // initiative id -> { title, description, url, kind, touched } - the Add form
  const initLinkEdit = new Map(); // initiative id -> { linkId, title, description, url, kind } - the one link being amended
  const initLinkStatus = new Map(); // initiative id -> { text, bad }
  const initLinkBusy = new Set(); // initiative ids with a link write in flight, so a double press is one write
  let initLinkArm = ""; // the link id whose Delete has been pressed once and waits for the second
  let initLinkDrag = ""; // the link id a drag started on, cleared when the drag ends
  let initLinkAddOpen = []; // the initiative ids whose Add form the reader opened - the form is NOT drawn until then

  // THE ADD FORM'S BOOK (public/core/link-add.js). The module owns the two presses and the save's close; this file owns
  // the array and the caret. A page that somehow loaded assistant.js without the module still draws the form closed
  // and still toggles it (the fallback is the same rule), rather than throwing on the first card.
  const linkAddRule = () => (globalThis.wtLinkAdd && typeof globalThis.wtLinkAdd.press === "function" ? globalThis.wtLinkAdd : null);
  function initLinkAddShown(id) {
    const api = linkAddRule();
    return api && typeof api.isOpen === "function" ? api.isOpen(initLinkAddOpen, id) : initLinkAddOpen.map(String).includes(String(id));
  }
  function initLinkAddPress(id) {
    const api = linkAddRule();
    if (api && typeof api.press === "function") {
      const next = api.press(initLinkAddOpen, id);
      initLinkAddOpen = Array.isArray(next.ids) ? next.ids : [];
      return String(next.focus || "") === String(id);
    }
    const key = String(id);
    if (initLinkAddOpen.map(String).includes(key)) {
      initLinkAddOpen = initLinkAddOpen.filter((x) => String(x) !== key);
      return false;
    }
    initLinkAddOpen = [...initLinkAddOpen, key];
    return true;
  }
  function initLinkAddClose(id) {
    const api = linkAddRule();
    initLinkAddOpen = api && typeof api.close === "function" ? api.close(initLinkAddOpen, id) : initLinkAddOpen.filter((x) => String(x) !== String(id));
  }
  const initLinkCardChip = (init) => (globalThis.wtLinkAdd && typeof globalThis.wtLinkAdd.cardChip === "function" ? globalThis.wtLinkAdd.cardChip(init) : null);

  const linkKinds = () => (Array.isArray(initDoc?.caps?.linkKinds) && initDoc.caps.linkKinds.length ? initDoc.caps.linkKinds : LINK_KIND_FALLBACK);
  const linkKindOf = (url) => (globalThis.wtLinkKind && typeof globalThis.wtLinkKind.kindOf === "function" ? globalThis.wtLinkKind.kindOf(url) : "unknown");
  const linkKindLabel = (kind) => (globalThis.wtLinkKind && typeof globalThis.wtLinkKind.labelOf === "function" ? globalThis.wtLinkKind.labelOf(kind) : String(kind || "unknown"));
  const linkKindClass = (kind) => `is-${String(kind || "unknown").trim().toLowerCase().replace(/\s+/g, "-")}`;
  // THE COLOUR COMES FROM THE CLASSIFIER'S OWN MAP (public/core/link-kind.js `chipStyle`), so the chip this pane draws
  // and the chip the Links tab draws answer the colour question from one place. The class above stays as the hook; it
  // carries no colour of its own any more.
  const linkKindStyle = (kind) => (globalThis.wtLinkKind && typeof globalThis.wtLinkKind.chipStyle === "function" ? globalThis.wtLinkKind.chipStyle(kind) : "");
  function setLinkStatus(id, text, bad = false) {
    if (!text) initLinkStatus.delete(String(id));
    else initLinkStatus.set(String(id), { text: String(text), bad });
  }
  // THE FOUR CHIPS, as one radio group. A real input each, so Space picks one and the group is announced as a choice;
  // the chip is the input's label. `chosen` is the detector's answer on first paint and the person's own answer after
  // they press one - the two are the same state, which is why "pre-filled" and "confirmed" cannot disagree.
  function initLinkKindChipsHtml(key, chosen, disabled) {
    return linkKinds()
      .map(
        (kind) =>
          `<label class="init-link-kind ${linkKindClass(kind)}" title="${esc(`file this as ${linkKindLabel(kind).toLowerCase()}`)}"><input type="radio" name="init-link-kind-${esc(key)}" value="${esc(kind)}" data-init-linkkind="${esc(key)}"${chosen === kind ? " checked" : ""}${disabled ? " disabled" : ""}><span class="chip">${esc(linkKindLabel(kind))}</span></label>`,
      )
      .join("");
  }
  function initLinkCountLine(links) {
    const counts = linkKinds()
      .map((kind) => ({ kind, n: (Array.isArray(links) ? links : []).filter((l) => String(l.kind) === kind).length }))
      .filter((x) => x.n > 0);
    if (!counts.length) return "";
    return counts.map((x) => `${x.n} ${x.n === 1 ? linkKindLabel(x.kind).toLowerCase() : LINK_KIND_PLURAL[x.kind] || linkKindLabel(x.kind).toLowerCase()}`).join(", ");
  }
  // ONE LINK, as a row: the grip and the arrows, the kind chip, the title as the anchor (a real href, a new tab and
  // rel=noopener so the panel keeps its window), the description under it and the two controls the reader owns. The
  // CONTROLS SIT IN THE HEAD, LEFT OF THE POSITION COUNTER AND THE ARROWS (row 887): the row costs one line less than
  // the stacked Edit/Remove block did, the hit areas keep their 24px floor, and the DOM order is the tab order - Edit
  // and Remove read before the up and down arrows, exactly as the reader asked. The row being edited becomes the form
  // instead of the words, exactly as a note's row does.
  function initLinkRowHtml(init, link, index, total) {
    const editing = initLinkEdit.get(String(init.id))?.linkId === String(link.id);
    const armed = initLinkArm === String(link.id);
    const busy = initLinkBusy.has(String(init.id));
    const title = String(link.title || "");
    const url = String(link.url || "");
    const kindLabel = linkKindLabel(link.kind);
    // WHEN THE LINK WAS ADDED (row 1181), drawn between the kind chip and the title: its own span, the reader's own
    // clock in one fixed-width shape, and the stored ISO stamp carried whole in the tooltip. A row with no stamp - only
    // a hand-edited store can still produce one - draws an EMPTY span marked `is-empty` (hidden by the sheet) instead
    // of "Invalid Date", a bare dash, or a gap that pushes the title sideways.
    const addedIso = String(link.createdAt || "");
    const addedAt = addedIso ? new Date(addedIso) : null;
    const addedText =
      addedAt && !Number.isNaN(addedAt.getTime())
        ? `${addedAt.getFullYear()}-${String(addedAt.getMonth() + 1).padStart(2, "0")}-${String(addedAt.getDate()).padStart(2, "0")} ${String(addedAt.getHours()).padStart(2, "0")}:${String(addedAt.getMinutes()).padStart(2, "0")}`
        : "";
    if (editing) {
      const e = initLinkEdit.get(String(init.id));
      const key = `${init.id}|${link.id}`;
      return `<div class="init-link is-editing" data-init-link="${esc(link.id)}" data-init-link-kind="${esc(link.kind)}" data-init-link-order="${Number(link.order) || index + 1}">
        <div class="init-linkedit" data-init-linkform="${esc(key)}">
          <input type="text" class="init-notefield init-linktitle" data-init-linkfield="editTitle" maxlength="${Number(initDoc?.caps?.linkTitle) || 120}" spellcheck="false" aria-label="link title" value="${esc(e.title)}">
          <input type="text" class="init-notefield init-linkurl" data-init-linkfield="editUrl" maxlength="${Number(initDoc?.caps?.linkUrl) || 2048}" spellcheck="false" aria-label="link url" value="${esc(e.url)}">
          <input type="text" class="init-notefield init-linkdesc" data-init-linkfield="editDescription" maxlength="${Number(initDoc?.caps?.linkDescription) || 500}" spellcheck="false" aria-label="link description (optional)" value="${esc(e.description)}">
          <div class="init-link-kinds" role="radiogroup" aria-label="link kind - required">${initLinkKindChipsHtml(key, e.kind, busy)}</div>
          <div class="init-link-write-row">
            <button type="button" class="init-mini primary" data-init-linkeditsave="${esc(key)}"${busy ? " disabled" : ""}>Save link</button>
            <button type="button" class="init-mini" data-init-linkcancel="${esc(init.id)}">Cancel</button>
            <span class="as-hint">the kind stays required after an edit - changing the url re-detects it</span>
          </div>
        </div>
      </div>`;
    }
    return `<div class="init-link" data-init-link="${esc(link.id)}" data-init-link-kind="${esc(link.kind)}" data-init-link-order="${Number(link.order) || index + 1}">
      <div class="init-link-head">
        <span class="init-link-grip" draggable="true" data-init-link-grip="${esc(link.id)}" aria-hidden="true" title="drag to reorder - or use the arrows beside it">⠿</span>
        <span class="chip init-link-chip ${linkKindClass(link.kind)}" data-init-link-chip="${esc(link.kind)}" style="${esc(linkKindStyle(link.kind))}" title="${esc(`${kindLabel} - the kind this link is filed as`)}">${esc(kindLabel)}</span>
        <span class="init-link-when${addedText ? "" : " is-empty"}" data-init-link-when="${esc(addedIso)}" title="${esc(addedText ? `added ${addedIso}` : "no added stamp recorded for this link")}">${esc(addedText)}</span>
        <a class="init-link-title" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(`${url} - opens in a new tab`)}">${esc(title)}</a>
        <span class="init-link-actions">
          <button type="button" class="init-mini init-link-edit" data-init-linkedit="${esc(init.id)}|${esc(link.id)}"${busy ? " disabled" : ""} title="change this link's title, url, description or kind - the position stays where it is">Edit</button>
          <button type="button" class="init-mini init-link-del${armed ? " is-armed" : ""}" data-init-linkdel="${esc(init.id)}|${esc(link.id)}"${busy ? " disabled" : ""} title="${armed ? "press again and this initiative's chip goes - the reference itself stays on the board" : "remove this reference from this initiative - the reference stays on the Links tab, where it can be put away"}">${armed ? "Remove from here?" : "Remove"}</button>
        </span>
        <span class="init-link-pos as-hint" title="position ${Number(link.order) || index + 1} of ${total}">${Number(link.order) || index + 1}</span>
        <span class="init-link-arrows">
          <button type="button" class="init-mini init-link-up" data-init-linkup="${esc(init.id)}|${esc(link.id)}"${index === 0 || busy ? " disabled" : ""} aria-label="${esc(`move ${title} up`)}" title="${index === 0 ? "already first - this is the top of the list" : "move this link up one place - the same write the drag makes"}">↑</button>
          <button type="button" class="init-mini init-link-down" data-init-linkdown="${esc(init.id)}|${esc(link.id)}"${index === total - 1 || busy ? " disabled" : ""} aria-label="${esc(`move ${title} down`)}" title="${index === total - 1 ? "already last - this is the foot of the list" : "move this link down one place - the same write the drag makes"}">↓</button>
        </span>
      </div>
      ${link.description ? `<p class="init-link-desc">${esc(link.description)}</p>` : ""}
    </div>`;
  }
  // THE SECTION. The head is the fold control (a real button, aria-expanded, the count inside it), the body holds the
  // ordered list and the Add form. The count by kind is on the head so a folded section still says what it holds - the
  // same reason the note log keeps its count there.
  function initLinksSectionHtml(init) {
    const links = Array.isArray(init.links) ? init.links : [];
    const count = Number.isFinite(Number(init.linkCount)) ? Number(init.linkCount) : links.length;
    const caps = initDoc?.caps || {};
    const capTitle = Number(caps.linkTitle) || 120;
    const capDescription = Number(caps.linkDescription) || 500;
    const capUrl = Number(caps.linkUrl) || 2048;
    const capLinks = Number(caps.links) || 100;
    const open = initLinksOpen.has(String(init.id));
    const blocked = initBlocked();
    const busy = initLinkBusy.has(String(init.id));
    const status = initLinkStatus.get(String(init.id));
    const countLine = initLinkCountLine(links);
    const draft = initLinkDraft.get(String(init.id)) || { title: "", description: "", url: "", kind: "", touched: false };
    const chosen = draft.kind || linkKindOf(draft.url);
    const list = links.length
      ? `<div class="init-links" data-init-links-list="${esc(init.id)}">${links.map((l, at) => initLinkRowHtml(init, l, at, links.length)).join("")}</div>`
      : `<div class="init-links-empty" data-init-links-empty="${esc(init.id)}">
          <b>Nothing filed here yet</b>
          <span>What belongs: the ticket this work started from, the pull request that ships it, the document that explains it. Each row takes a title, the http(s) url, a description, and the kind that says which of the three it is - the url's own kind is detected and you confirm it.</span>
        </div>`;
    const bodyId = `init-links-body-${String(init.id)}`;
    const formId = `init-linkadd-${String(init.id)}`;
    const addOpen = initLinkAddShown(init.id);
    // THE ADD FORM IS A DISCLOSURE, NOT THE SECTION'S PERMANENT FURNITURE (row 831). The Links head carries the way in:
    // one press on Add draws the form under the list and puts the caret in its title, a second press closes it, and a
    // save closes it too - the section's own head still opens the section without a form nobody asked for.
    const addForm = `<div class="init-linkadd" id="${esc(formId)}" data-init-linkform="${esc(init.id)}">
          <div class="init-link-write-row">
            <input type="text" class="init-notefield init-linktitle" data-init-linkfield="addTitle" maxlength="${capTitle}" spellcheck="false" aria-label="${esc(`title for a link on ${init.title}`)}" placeholder="title - what this points at" value="${esc(draft.title)}"${blocked ? " disabled" : ""}>
            <input type="text" class="init-notefield init-linkurl" data-init-linkfield="addUrl" maxlength="${capUrl}" spellcheck="false" aria-label="link url - http(s) only" placeholder="https://..." value="${esc(draft.url)}"${blocked ? " disabled" : ""}>
          </div>
          <input type="text" class="init-notefield init-linkdesc" data-init-linkfield="addDescription" maxlength="${capDescription}" spellcheck="false" aria-label="link description (optional)" placeholder="description (optional) - why this matters" value="${esc(draft.description)}"${blocked ? " disabled" : ""}>
          <div class="init-link-kinds" role="radiogroup" aria-label="link kind - required">${initLinkKindChipsHtml(init.id, chosen, blocked || busy)}</div>
          <div class="init-link-write-row">
            <button type="button" class="init-mini primary init-linksave" data-init-linksave="${esc(init.id)}"${blocked || busy ? " disabled" : ""} title="file this link - the kind chip is the one that saves, so confirm or change it first">Add link</button>
            <span class="as-hint init-link-cap" data-init-link-cap>${capTitle} title / ${capDescription} description / ${capUrl} url - kind required, over-cap refused</span>
          </div>
        </div>`;
    return `<section class="init-linksfold${open ? "" : " is-folded"}" data-init-links="${esc(init.id)}" aria-label="${esc(`links on ${init.title}`)}">
      <div class="init-linksheadrow">
        <button type="button" class="init-proj init-foldhead init-linkshead" data-init-links-fold="${esc(init.id)}" aria-expanded="${open ? "true" : "false"}" aria-controls="${esc(bodyId)}" title="${open ? "fold the links - the head keeps the count, and a link filed while it is folded only moves the count" : "unfold the links - the list comes back, and the draft you left is still in it"}">
          <span class="init-caret" aria-hidden="true">${open ? "▾" : "▸"}</span>
          <span class="init-sechead-name">Links</span>
          <span class="chip init-links-count${count ? "" : " is-zero"}" data-init-links-count="${esc(init.id)}" title="${esc(`${count} link${count === 1 ? "" : "s"} on this initiative - the section holds ${capLinks}, and a full section refuses rather than dropping the oldest`)}">${count}</span>
          <span class="as-hint init-links-note">${open ? countLine || "tickets, pull requests, documents" : `${countLine || "no links yet"} - press to unfold`}</span>
        </button>
        <button type="button" class="init-mini init-linkaddpress${addOpen ? " is-open" : ""}" data-init-linkaddpress="${esc(init.id)}" aria-expanded="${addOpen ? "true" : "false"}"${blocked ? " disabled" : ""} title="${blocked ? "filing a link is refused on this card - your tier, or the store, says no writes" : addOpen ? "close the Add form - a saved link closes it too, and the draft you leave stays here" : "file a link on this initiative - this press draws the form and puts the caret in its title"}">${addOpen ? "Close" : "Add"}</button>
      </div>
      <div class="init-linksbody" id="${esc(bodyId)}"${open ? "" : " hidden"}>
        ${list}
        ${status ? `<div class="init-link-status${status.bad ? " is-bad" : ""}" role="status">${esc(status.text)}</div>` : ""}
        ${addOpen ? addForm : ""}
      </div>
    </section>`;
  }

  // ---- the links section's writes ---------------------------------------------------------------------------------
  // The four routes the store exposes, answered with the whole document so the tab adopts it rather than re-reading.
  // A refusal is shown with the STORE's sentence (the caps, the required kind, the non-http url) and nothing is drawn
  // as if it had saved.
  async function initLinkSend(method, route, body) {
    const r = await apiFetch(route, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) }, { timeoutMs: 12000 });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || `HTTP ${r.status}`), { data: d, status: r.status });
    return d;
  }
  function initLinkForm(initId, linkId = null) {
    const host = as$("as-initiatives");
    const key = linkId == null ? String(initId) : `${initId}|${linkId}`;
    return host ? host.querySelector(`[data-init-linkform="${CSS.escape(key)}"]`) : null;
  }
  // The Add form's title: the field the Add press puts the caret in. A function, not a selector at the call site, so
  // the focused field and the drawn form are the same initiative's by construction.
  function initLinkAddTitle(initId) {
    const form = initLinkForm(initId);
    return form ? form.querySelector('[data-init-linkfield="addTitle"]') : null;
  }
  function initLinkValues(initId, linkId = null) {
    const form = initLinkForm(initId, linkId);
    const prefix = linkId == null ? "add" : "edit";
    const val = (which) => (form ? String(form.querySelector(`[data-init-linkfield="${prefix}${which}"]`)?.value ?? "") : "");
    return {
      title: val("Title"),
      url: val("Url"),
      description: val("Description"),
      kind: String(form?.querySelector("[data-init-linkkind]:checked")?.value || ""),
    };
  }
  async function initLinkAdd(id) {
    const init = initById(String(id));
    if (!init || initLinkBusy.has(String(id))) return;
    const draft = initLinkDraft.get(String(id)) || {};
    const live = initLinkValues(id);
    const values = {
      title: String(live.title || draft.title || ""),
      url: String(live.url || draft.url || ""),
      description: String(live.description !== "" ? live.description : draft.description || ""),
      kind: String(live.kind || draft.kind || ""),
    };
    if (!values.title.trim()) {
      setLinkStatus(id, "a link needs a title - one line saying what it points at", true);
      renderAssistantInitiatives(true);
      return;
    }
    if (!values.kind) {
      setLinkStatus(id, `the kind is required - pick ${linkKinds().join(", ")}; the url's detected kind is pre-filled, and you confirm it`, true);
      renderAssistantInitiatives(true);
      return;
    }
    initLinkBusy.add(String(id));
    try {
      const d = await initLinkSend("POST", `/api/initiatives/${encodeURIComponent(String(id))}/links`, { title: values.title, description: values.description, url: values.url, kind: values.kind });
      adoptInitiatives(d);
      initLinkDraft.delete(String(id));
      initLinkArm = "";
      // A SAVED LINK CLOSES THE FORM (public/core/link-add.js `close`). The status line under the list carries the
      // answer, so the reader still reads what was filed; a duplicate is not a save - the section kept the earlier row,
      // and the form stays open on the words that need changing.
      if (!d.duplicate) initLinkAddClose(id);
      const saved = d.link || {};
      setLinkStatus(
        id,
        d.duplicate
          ? `that url is already in this section as "${String(saved.title || "").slice(0, 60)}" - the row above is the one it kept`
          : `filed "${String(saved.title || "").slice(0, 60)}" as a ${linkKindLabel(saved.kind).toLowerCase()}`,
        false,
      );
    } catch (err) {
      setLinkStatus(id, String((err && err.message) || err), true);
    } finally {
      initLinkBusy.delete(String(id));
    }
    renderAssistantInitiatives(true);
  }
  function initLinkEditStart(id, linkId) {
    const init = initById(String(id));
    const link = (Array.isArray(init?.links) ? init.links : []).find((l) => String(l.id) === String(linkId));
    if (!init || !link) return;
    initLinkEdit.set(String(id), {
      linkId: String(link.id),
      title: String(link.title || ""),
      description: String(link.description || ""),
      url: String(link.url || ""),
      kind: String(link.kind || "unknown"),
    });
    initLinkArm = "";
    renderAssistantInitiatives(true);
  }
  function initLinkEditCancel(id) {
    initLinkEdit.delete(String(id));
    renderAssistantInitiatives(true);
  }
  async function initLinkEditSave(id, linkId) {
    const init = initById(String(id));
    if (!init || initLinkBusy.has(String(id))) return;
    const live = initLinkValues(id, linkId);
    if (!live.kind) {
      setLinkStatus(id, `the kind is required - pick ${linkKinds().join(", ")}; a link never saves without one`, true);
      renderAssistantInitiatives(true);
      return;
    }
    initLinkBusy.add(String(id));
    try {
      const d = await initLinkSend("PATCH", `/api/initiatives/${encodeURIComponent(String(id))}/links/${encodeURIComponent(String(linkId))}`, {
        title: live.title,
        description: live.description,
        url: live.url,
        kind: live.kind,
      });
      adoptInitiatives(d);
      initLinkEdit.delete(String(id));
      setLinkStatus(id, d.changed === false ? "nothing changed on that link" : `saved "${String(d.link?.title || "").slice(0, 60)}"`, false);
    } catch (err) {
      setLinkStatus(id, String((err && err.message) || err), true);
    } finally {
      initLinkBusy.delete(String(id));
    }
    renderAssistantInitiatives(true);
  }
  async function initLinkDelete(id, linkId) {
    if (initLinkBusy.has(String(id))) return;
    initLinkBusy.add(String(id));
    try {
      const d = await initLinkSend("DELETE", `/api/initiatives/${encodeURIComponent(String(id))}/links/${encodeURIComponent(String(linkId))}`, {});
      adoptInitiatives(d);
      initLinkArm = "";
      setLinkStatus(id, `removed "${String(d.deleted?.title || "").slice(0, 60)}" from this initiative - the reference stays on the Links tab`, false);
    } catch (err) {
      setLinkStatus(id, String((err && err.message) || err), true);
    } finally {
      initLinkBusy.delete(String(id));
    }
    renderAssistantInitiatives(true);
  }
  // ONE REORDER WRITE, shared by the arrows and the drag: the whole section in its new order, once each.
  async function initLinkReorder(id, ids) {
    if (initLinkBusy.has(String(id))) return;
    const before = (Array.isArray(initById(String(id))?.links) ? initById(String(id)).links : []).map((l) => String(l.id));
    if (before.length !== ids.length || before.every((x, at) => x === ids[at])) return;
    initLinkBusy.add(String(id));
    try {
      const d = await initLinkSend("POST", `/api/initiatives/${encodeURIComponent(String(id))}/links/reorder`, { ids });
      adoptInitiatives(d);
      setLinkStatus(id, "the list is in the order you set - every row kept its place in the store", false);
    } catch (err) {
      setLinkStatus(id, String((err && err.message) || err), true);
    } finally {
      initLinkBusy.delete(String(id));
    }
    renderAssistantInitiatives(true);
  }
  function initLinkMove(id, linkId, delta) {
    const links = Array.isArray(initById(String(id))?.links) ? initById(String(id)).links : [];
    const ids = links.map((l) => String(l.id));
    const at = ids.indexOf(String(linkId));
    const to = at + Number(delta);
    if (at < 0 || to < 0 || to >= ids.length) return;
    ids.splice(at, 1);
    ids.splice(to, 0, String(linkId));
    void initLinkReorder(id, ids);
  }
  // THE DRAG. The grip is the handle; the list under it answers the drop. Every event is scoped to the row's own list,
  // so a drag on one initiative's section can never reorder another's.
  const initLinkPaneEl = as$("as-initiatives");
  if (initLinkPaneEl && !initLinkPaneEl.dataset.initLinkDrag) {
    initLinkPaneEl.dataset.initLinkDrag = "1";
    const clearLinkDrag = () => {
      initLinkDrag = "";
      for (const row of initLinkPaneEl.querySelectorAll(".init-link.is-dragging, .init-link.is-dropover")) row.classList.remove("is-dragging", "is-dropover");
    };
    initLinkPaneEl.addEventListener("dragstart", (e) => {
      const grip = e.target && e.target.closest ? e.target.closest("[data-init-link-grip]") : null;
      if (!grip) return;
      initLinkDrag = String(grip.dataset.initLinkGrip || "");
      const row = grip.closest("[data-init-link]");
      if (row) row.classList.add("is-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        try {
          e.dataTransfer.setData("text/plain", initLinkDrag);
        } catch {
          /* a browser that refuses the data still drags, and the id is held in initLinkDrag */
        }
      }
    });
    initLinkPaneEl.addEventListener("dragover", (e) => {
      if (!initLinkDrag) return;
      const row = e.target && e.target.closest ? e.target.closest("[data-init-link]") : null;
      if (!row || row.classList.contains("is-dragging")) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      for (const other of initLinkPaneEl.querySelectorAll(".init-link.is-dropover")) other.classList.remove("is-dropover");
      row.classList.add("is-dropover");
    });
    initLinkPaneEl.addEventListener("dragend", clearLinkDrag);
    initLinkPaneEl.addEventListener("drop", (e) => {
      if (!initLinkDrag) return;
      const row = e.target && e.target.closest ? e.target.closest("[data-init-link]") : null;
      const list = row ? row.closest("[data-init-links-list]") : null;
      if (!row || !list) {
        clearLinkDrag();
        return;
      }
      e.preventDefault();
      const id = String(list.dataset.initLinksList || "");
      const ids = [...list.querySelectorAll("[data-init-link]")].map((r) => String(r.dataset.initLink));
      const from = ids.indexOf(String(initLinkDrag));
      const to = ids.indexOf(String(row.dataset.initLink));
      clearLinkDrag();
      if (from < 0 || to < 0 || from === to) return;
      const moved = ids.splice(from, 1)[0];
      ids.splice(to, 0, moved);
      void initLinkReorder(id, ids);
    });
  }

  // ---- the note log's three writes -------------------------------------------------------------------------------
  // ADD APPENDS, EDIT AMENDS, DELETE REMOVES - the three routes lib/initiatives.js exposes, and the answer carries the
  // whole document the next GET would have answered, so the tab adopts it rather than re-reading. The bounds the form
  // draws (maxlength) are the store's own caps, and the store's sentence is what an over-cap or duplicate write shows:
  // a note is never clipped to fit, because a quietly shortened decision is worse than a refused one.
  function noteFormAt(key) {
    const host = as$("as-initiatives");
    const form = host ? host.querySelector(`[data-init-noteform="${CSS.escape(String(key))}"]`) : null;
    const val = (which) => (form ? String(form.querySelector(`[data-init-notefield="${which}"]`)?.value ?? "") : "");
    return { text: val("text") || val("editText"), label: val("label") || val("editLabel"), hasLabel: Boolean(form?.querySelector('[data-init-notefield="label"], [data-init-notefield="editLabel"]')) };
  }
  function noteValuesFor(id) {
    // The write box's key is the initiative; an edit form's key is initiative|note. Both are read from the DOM at the
    // press, so what the reader last typed is what is sent even if a snapshot repainted under the caret.
    const draft = initNoteDraft.get(String(id)) || { text: "", label: "" };
    const live = noteFormAt(id);
    return { text: String(live.text || draft.text || ""), label: String(live.label || draft.label || "") };
  }
  async function initNoteAdd(id) {
    const init = initById(String(id));
    if (!init || initNoteBusy.has(String(id))) return;
    const { text: rawText, label: rawLabel } = noteValuesFor(id);
    const text = String(rawText || "").trim();
    const label = String(rawLabel || "").trim();
    if (!text) {
      setNoteStatus(id, "a note needs something to remember - a sentence, a ticket id, a link, or a decision", true);
      renderAssistantInitiatives(true);
      return;
    }
    initNoteBusy.add(String(id));
    try {
      const d = await initPost("/api/initiatives/notes/add", { id, text, label });
      adoptInitiatives(d);
      initNoteDraft.delete(String(id));
      initNoteArm = "";
      if (d.duplicate) setNoteStatus(id, "that url is already on this initiative - the row above is the one it kept, and the label it already had is not overwritten", false);
      else if (d.note?.kind === "link") setNoteStatus(id, `linked - a ${noteHostWord(d.note.host)} chip for ${noteLinkWords(d.note)}`, false);
      else setNoteStatus(id, "noted - it is the newest line in the log", false);
    } catch (err) {
      setNoteStatus(id, String((err && err.message) || err), true);
    } finally {
      initNoteBusy.delete(String(id));
    }
    renderAssistantInitiatives(true);
  }
  function initNoteEditStart(id, noteId) {
    const init = initById(String(id));
    const note = (Array.isArray(init?.notes) ? init.notes : []).find((n) => String(n.id) === String(noteId));
    if (!note) return;
    initNoteArm = "";
    initNoteEdit.set(String(id), { noteId: String(note.id), text: String(note.text || ""), label: String(note.label || "") });
    renderAssistantInitiatives(true);
    // THE CARET LANDS IN THE WORDS BEING AMENDED, not on the button that is no longer there: the row the reader
    // pressed has become a form, and the first thing they want is its text.
    as$("as-initiatives")?.querySelector(`[data-init-noteform="${CSS.escape(`${id}|${note.id}`)}"] textarea`)?.focus({ preventScroll: true });
  }
  function initNoteEditCancel(id) {
    initNoteEdit.delete(String(id));
    renderAssistantInitiatives(true);
  }
  async function initNoteEditSave(id) {
    const init = initById(String(id));
    const edit = initNoteEdit.get(String(id));
    if (!init || !edit || initNoteBusy.has(String(id))) return;
    const note = (Array.isArray(init.notes) ? init.notes : []).find((n) => String(n.id) === String(edit.noteId));
    const live = noteFormAt(`${id}|${edit.noteId}`);
    const text = String(live.text || edit.text || "").trim();
    if (!text) {
      setNoteStatus(id, "a note needs something to remember - clearing it would leave an empty line in the log", true);
      renderAssistantInitiatives(true);
      return;
    }
    const body = { id, note: edit.noteId, text };
    // A label belongs to a link, and the store refuses it on prose: it is sent only for a link, and a link keeps the
    // label field whether or not the words were changed.
    if (String(note?.kind) === "link") body.label = String(live.hasLabel ? live.label : note?.label || "").trim();
    initNoteBusy.add(String(id));
    try {
      const d = await initPost("/api/initiatives/notes/edit", body);
      adoptInitiatives(d);
      initNoteEdit.delete(String(id));
      setNoteStatus(id, d.changed === false ? "nothing changed - the words are the same ones" : "saved - the author stamp is untouched, and the change is stamped beside it", false);
    } catch (err) {
      setNoteStatus(id, String((err && err.message) || err), true);
    } finally {
      initNoteBusy.delete(String(id));
    }
    renderAssistantInitiatives(true);
  }
  async function initNoteDelete(id, noteId) {
    if (initNoteBusy.has(String(id))) return;
    initNoteBusy.add(String(id));
    try {
      const d = await initPost("/api/initiatives/notes/delete", { id, note: noteId });
      adoptInitiatives(d);
      initNoteArm = "";
      if (initNoteEdit.get(String(id))?.noteId === String(noteId)) initNoteEdit.delete(String(id));
      setNoteStatus(id, "deleted - the line is out of the log, and the panel's own log keeps who removed it", false);
    } catch (err) {
      setNoteStatus(id, String((err && err.message) || err), true);
    } finally {
      initNoteBusy.delete(String(id));
    }
    renderAssistantInitiatives(true);
  }

  function initCardHtml(init, at = 0, count = 1) {
    const blocked = initBlocked();
    const desc = String(init.description || "").trim();
    const projects = init.projects || [];
    const assistants = init.assistants || [];
    const editing = initEditId === init.id;
    const adding = initAddId === init.id;
    const open = initOpen.has(init.id);
    // A folded description is drawn as a body to be measured (`data-init-desc-cut`), never as text with an ellipsis
    // typed on: where line two stops is decided on the element, in paintInitDescription below.
    const descMore = open && initDescMore.has(init.id);
    const assistantsOpen = initAssistOpen.has(init.id);
    const historyOpen = initHistoryOpen.has(init.id);
    const history = Array.isArray(init.history) ? init.history : [];
    // THE FOUR CARD CONTROLS LIVE IN THE CARD'S HEAD (row 1138). One group at the head's right edge, drawn on EVERY
    // card, open or folded, in the order edit, up, down, archive, and as SYMBOLS only: the wave rows already draw a
    // pencil, two chevrons and a delete can (public/core/waves-lane.js), so the card borrows that family and takes an
    // archive box for its fourth, because archiving is not deleting. The words came off the face, not out of the page:
    // every button keeps its data-* routing key, its aria-label and its title. `position` is the server's own 1-based
    // place in the list it answered with (routes/initiatives.js), so the disabled ends and the target the press sends
    // are the same facts the store holds. Each press is a write on its own - no Save button, no drag, no batched
    // "apply" that could leave the tab and the store disagreeing.
    const position = Number(init.position) > 0 ? Number(init.position) : at + 1;
    const total = Math.max(1, Number(count) || 1);
    // A PINNED CARD KEEPS ITS PLACE AND NEVER REORDERS (the reader's ask), so its two arrows are drawn disabled with
    // the sentence that says why: a press would write a positional move the pinned block never shows. `pinned` is the
    // record's own flag, and Unpin is the one control that gives the arrows back.
    const pinned = init.pinned === true;
    // BOTH GESTURES ARE ON THE ARROWS (row 887): a plain press is one place, Ctrl+press is the top or the bottom of the
    // active list, and the sentence at an end says the press would do nothing rather than leaving a dead arrow. The
    // same helper the press reads, so the card's promise and the write cannot drift apart.
    const upHint = initArrowHint({ up: true, position, total, pinned });
    const downHint = initArrowHint({ up: false, position, total, pinned });
    // The icons travel in from the lane module rather than being copied here: one pencil and one pair of chevrons for
    // both surfaces (public/core/waves-lane.js exports them), and the archive box is that family's fourth member.
    const icon = (name) => String(wtWavesLane[name] || "");
    const headActsHtml = `<span class="init-acts" role="group" aria-label="the controls for this initiative - open its pre-written prompts, edit its words, move it one place, or archive it">
          ${/* THE PROMPT BUTTON, IN THE CARD'S OWN HEAD (queue row 1618, the reader's second design). It is drawn on
               EVERY card, open or folded, with or without assistants: the Assistants fold only lists assistants that
               have FILED a task and it starts collapsed, so a button on a row would be missing on exactly the fresh
               initiative a reader wants to prompt. A press opens the sheet public/initiative-prompts.js reads from
               docs/initiative-prompts.json; WHO the prompt goes to is chosen by the chips inside that sheet, and it is
               never disabled by the membership tier - reading a prompt and sending a message is not a write on the
               map. ITS FACE IS A PICTURE SINCE ROW 1756: the reader circled this one control standing in a row of four
               glyphs and asked for the word to go. It is now the memo emoji alone, on the same 22px box as the pencil
               and the carets (public/initiative-prompts.js holds the rule), and the aria-label and title below are
               UNCHANGED and carry every word the face dropped - an icon-only control with no label is a control a
               screen reader cannot name. */ ""}
          <button type="button" class="init-prompt" data-init-prompt="${esc(init.id)}" aria-haspopup="dialog" aria-label="${esc(`pre-written prompts about ${init.title}`)}" title="${esc(`pre-written prompts about ${init.title} - one press fills the chosen assistant's own box and submits it the way a typed message goes: queued behind a live turn, or a run of its own when that thread is idle`)}">📝</button>
          <button type="button" class="init-mini init-act init-edit" data-init-edit="${esc(init.id)}"${blocked || editing ? " disabled" : ""} aria-label="edit the title and the description - the words are free to change, unlike who is behind the work" title="edit the title and the description - the words are free to change, unlike who is behind the work">${icon("WAVE_ICON_PENCIL")}</button>
          <button type="button" class="init-mini init-act init-up" data-init-up="${esc(init.id)}"${blocked || pinned || position <= 1 ? " disabled" : ""} aria-label="${esc(`move ${init.title} one place up, or to the top with Ctrl`)}" title="${esc(upHint)}">${icon("WAVE_ICON_UP")}</button>
          <button type="button" class="init-mini init-act init-down" data-init-down="${esc(init.id)}"${blocked || pinned || position >= total ? " disabled" : ""} aria-label="${esc(`move ${init.title} one place down, or to the bottom with Ctrl`)}" title="${esc(downHint)}">${icon("WAVE_ICON_DOWN")}</button>
          <button type="button" class="init-mini init-act init-archive" data-init-archive="${esc(init.id)}"${blocked ? " disabled" : ""} aria-label="put this initiative away - refused while a wave or a task under it is still open, and nothing is detached, lost or renumbered when it goes" title="put this initiative away - refused while a wave or a task under it is still open, and nothing is detached, lost or renumbered when it goes">${icon("WAVE_ICON_ARCHIVE")}</button>
        </span>`;
    const fold = (name) => initFolds.has(`${init.id}::${name}`);
    const projectsHtml = projects.length
      ? projects
          .map((p) => {
            const projOpen = fold(p.name);
            const trees = projOpen ? p.trees.map((t) => initTreeRowHtml(init, p.name, t)).join("") : "";
            return `<div class="init-project">
              <button type="button" class="init-proj" data-init-fold="${esc(init.id)}::${esc(p.name)}" aria-expanded="${projOpen ? "true" : "false"}" title="${projOpen ? "fold" : "unfold"} ${esc(p.name)}'s worktrees - a project is folded until you open it">
                <span class="init-caret">${projOpen ? "▾" : "▸"}</span>
                <span class="init-proj-name">${esc(p.name)}</span>
                <span class="chip" title="${p.trees.length} worktree${p.trees.length === 1 ? "" : "s"} in this project">${p.trees.length} tree${p.trees.length === 1 ? "" : "s"}</span>
              </button>
              ${projOpen ? `<div class="init-trees">${trees}</div>` : ""}
            </div>`;
          })
          .join("")
      : `<div class="init-none init-no-trees"><b>No worktrees yet</b><span>Add a worktree puts the first one here, and your tier decides whether it asks first</span></div>`;
    const assistHtml = assistants.length
      ? assistantsOpen
        ? `<div class="init-assists">${assistants.map((a) => initAssistantRowHtml(init, a)).join("")}</div>`
        : ""
      : `<div class="init-none init-no-assist"><span>no assistant has worked on these worktrees yet</span></div>`;
    const editHtml = editing
      ? `<div class="init-form" data-init-editform="${esc(init.id)}">
          <label class="as-role-caption" for="as-init-edit-title-${esc(init.id)}">title</label>
          <input type="text" id="as-init-edit-title-${esc(init.id)}" data-init-field="editTitle" maxlength="${Number(initDoc?.caps?.title) || 120}" spellcheck="false" value="${esc(initDraft.editTitle)}">
          <label class="as-role-caption" for="as-init-edit-desc-${esc(init.id)}">description</label>
          <textarea class="as-note-box" id="as-init-edit-desc-${esc(init.id)}" data-init-field="editDesc" rows="3" spellcheck="false" placeholder="what this piece of work is, in a line or two">${esc(initDraft.editDesc)}</textarea>
          <label class="as-role-caption">tags</label>
          ${initTagPickerHtml()}
          <div class="as-actions">
            <button type="button" class="primary" data-init-save="${esc(init.id)}"${blocked ? " disabled" : ""}>Save words</button>
            <button type="button" data-init-cancel="edit">Cancel</button>
            <span class="as-hint">you and the assistants may edit these; your tier decides whether that asks first, and membership is the part it is really for</span>
          </div>
        </div>`
      : "";
    // THE DESCRIPTION, IN ITS THREE DRAWINGS (row 295, ask 2). A card folded to its title shows the first two lines
    // with three dots where they stop - the measured cut above, unchanged. An expanded card draws THE WHOLE TEXT and
    // clamps it to three lines with CSS, with show more / show less beside the label: the clamp is a line box, so
    // every word is still in the DOM to be found, searched and copied out of Edit, and the control only lifts a rule.
    // A description that fits the clamp gains no control at all - paintInitDescriptions measures it in the same task,
    // before a frame is drawn, so the reader never sees a button that would do nothing. Selection over the drawn
    // text is OFF (row 984, public/initiatives.css section 11): the read-only card is a map a reader presses, and the
    // Edit form is where its words are selected and copied.
    const descBody = desc
      ? open
        ? `<p class="init-desc${descMore ? "" : " is-clamped"}" data-init-desc-body="${esc(init.id)}">${esc(desc)}</p>`
        : `<p class="init-desc is-cut" data-init-desc-body="${esc(init.id)}" data-init-desc-cut>${esc(desc)}</p>`
      : `<p class="init-desc is-empty">no description yet - Edit says what this piece of work is</p>`;
    const descHtml = desc && open
      ? `<div class="init-descfold" data-init-desc-row="${esc(init.id)}">
          <div class="init-desc-head">
            <span class="init-desc-label">Description</span>
            <button type="button" class="init-mini init-desc-more" data-init-desc-fold="${esc(init.id)}" data-init-desc-more aria-expanded="${descMore ? "true" : "false"}" title="${descMore ? "clamp the description back to its first three lines - the card stays open, and the whole text stays in the page" : "show the whole description, paragraph breaks and all - the card stays open"}">${descMore ? "show less" : "show more"}</button>
          </div>
          ${descBody}
        </div>`
      : descBody;
    // THE ROUTE MARK AND THE STATUS WORD (round A direction B at rest, round B 4.1 for the words). Both come from
    // `wtInitiativeFold.routeGlyph`, which reads only the payload: the status names the current station. The mark
    // itself is the LEDGER now (row 1386): one horizontal bar per wave, wave one on top, each bar split in
    // proportion to that wave's own cards by state. `wtInitiativeFold.waveLedger` owns the five rules (every bar
    // the full 58px whatever its wave's size, min(8, max(1.5, 64 / waves)) tall rows, the segments sharing the bar
    // in proportion to that wave's cards, parked in the same box with its amber, running outlined) and
    // the counts, which come from the members the expanded card's wave lane is already folded from. The glyph is
    // aria-hidden: the status word says the same fact in words, so the tab never carries a state in colour alone.
    const route = wtInitiativeFold.routeGlyph(init, initDoc?.waveStatus || null);
    const ledger = wtInitiativeFold.waveLedger(init, initDoc?.waveStatus || null);
    // THE MARK'S SLOT IS RESERVED ON EVERY CARD, OPEN OR FOLDED, and it is the same slot in both drawings: the
    // ledger sits in a fixed 58px gutter left of the title (public/initiatives.css, `--init-dot-slot`), so the
    // title does not move when the card opens and the reader does not lose the place they just clicked. Drawing
    // the mark only on the title card is what made the title slide left by its width on the press that unfolded it.
    const glyphHtml = `<span class="init-glyph" aria-hidden="true"${ledger.bars.length ? ` data-ledger-waves="${ledger.bars.length}" data-ledger-row="${ledger.rowH.toFixed(2)}" style="--ledger-row:${ledger.rowH.toFixed(3)}px"` : ""}${route.dots.length ? ` title="${esc(route.title)}"` : ""}>${ledger.bars
      .map((bar) => `<b class="init-bar" style="width:${bar.width}px">${bar.segs.map((seg) => `<i class="${seg.cls}" style="flex:${seg.n}"></i>`).join("")}</b>`)
      .join("")}</span>`;
    const statusHtml = `<span class="init-status ${route.tone}" data-init-status="${esc(init.id)}" title="${esc(route.title)}">${esc(route.label)}</span>`;
    // THE LINK COUNT ON THE MINIMIZED CARD (row 831). A folded card is a ledger row, not a way into the Links section,
    // so the section's count travels up to the counts sentence beside the projects, the worktrees and the assistants -
    // otherwise a reader has to unfold the card to learn that the work keeps three references. Drawn at zero too, like
    // its three neighbours: a row that grew a chip on the first link would shift sideways under the reader.
    const linkChip = !open ? initLinkCardChip(init) : null;
    // THE CARD'S THEME COLOUR (Ctrl+click its dot or its title, public/core/theme-hue.js): the class and the variable
    // are carried by the markup so a repaint, a poll or a reload keeps the hue the reader chose; the dots keep their
    // own colours because their colours ARE each wave's state.
    const initHue = initHues.get(String(init.id));
    return `<article class="as-group init-card${open ? "" : " is-titlecard"}${pinned ? " is-pinned" : ""}${!open && route.dots.length ? " has-route" : ""}${initHue == null ? "" : " has-init-hue"}" data-init-card="${esc(init.id)}"${initHue == null ? "" : ` style="--init-hue:${Number(initHue)}"`}>
      <!-- THE NAME'S ROW (row 295, ask 3): at a wide pane this row spans BOTH columns and sits above them. Row 1138 put
           the four card controls back INTO it, at its right edge, because the reader overruled the decision this
           comment used to record: the old rule was that nothing may sit beside the title, since a control in its flow
           takes width from it. The group is therefore sized to the wave rows' own 22px control and the title button
           keeps its flex: 1 1 auto and min-width: 0, so the symbols cost the title their width once and never again; the
           same head is drawn open and folded, so the title's break does not move when the card is unfolded. -->
      <div class="init-head">
        <button type="button" class="init-head-btn" data-init-card-toggle="${esc(init.id)}" aria-expanded="${open ? "true" : "false"}" title="this initiative ${open ? "is open - a press folds it back to its title card" : "is folded to its title card - a press unfolds it, and one open state is kept per initiative while the tab is open"}">
          ${glyphHtml}
          <span class="init-title">${esc(init.title)}</span>
          ${open ? `<span class="init-caret is-open" aria-hidden="true">▾</span>` : `<span class="init-caret" aria-hidden="true">▸</span>`}
        </button>
        ${headActsHtml}
      </div>
      ${descHtml}
      <div class="init-chips">
        ${pinned ? `<span class="chip init-pinbadge" data-init-pinbadge="${esc(init.id)}" title="pinned - it stays above the unpinned cards in the order the pins were made, and it never reorders; Unpin returns it to the place it held">pinned</span>` : ""}
        <button type="button" class="init-mini init-pin${pinned ? " is-pinned" : ""}" data-init-pin="${esc(init.id)}" aria-pressed="${pinned ? "true" : "false"}"${blocked ? " disabled" : ""} title="${esc(pinned ? "take the pin off - the card returns to the place it held in the list, and its arrows work again" : "pin this initiative - it draws above the other cards, keeps the order the pins were made in, and never reorders")}">${pinned ? "Unpin" : "Pin"}</button>
        <span class="chip" title="${init.projectCount} project${init.projectCount === 1 ? "" : "s"} this initiative spans">${init.projectCount} project${init.projectCount === 1 ? "" : "s"}</span>
        <span class="chip" title="${init.treeCount} worktree${init.treeCount === 1 ? "" : "s"} behind this piece of work">${init.treeCount} worktree${init.treeCount === 1 ? "" : "s"}</span>
        <span class="chip" title="${init.assistantCount} assistant${init.assistantCount === 1 ? "" : "s"} have worked on this initiative">${init.assistantCount} assistant${init.assistantCount === 1 ? "" : "s"}</span>
        ${linkChip ? `<span class="chip init-linkcount${linkChip.zero ? " is-zero" : ""}" data-init-linkcount="${esc(init.id)}" title="${esc(linkChip.title)}">${esc(linkChip.text)}</span>` : ""}
        ${statusHtml}
        ${initTagChipsHtml(init, open)}
        ${init.updatedAt ? `<span class="as-hint init-meta">edited ${esc(relTime(init.updatedAt))} ago${init.updatedBy && init.updatedBy !== "reader" ? ` by ${esc(init.updatedBy)}` : ""}</span>` : ""}
      </div>
      ${open
        ? `${editHtml}
      ${/* THE WAVE LANE (public/core/waves-lane.js). A lane inside this card, not a tab of its own: position, members and
           gate state, drawn from the same GET /api/initiatives read the rest of the card comes from. Every word is the
           server's fold - the state, the gate reads and which wave the stated order makes current - so a repaint cannot
           disagree with the route. The lane also AUTHORS a wave (Add, Edit, Up, Down, Delete); it still opens nothing,
           closes nothing and starts nothing, and every write answers the server's own fold. */ ""}
      ${wtWavesLane.laneHtml(init, initDoc?.waveStatus || null, esc, {
        // A writer exists in this panel, so the section is drawn even on a card with no waves - that empty case is the
        // only way to author the first one. The store's own unreadable state still wins inside the lane.
        canWrite: !blocked,
        form: waveForm && waveForm.initiativeId === init.id ? waveForm : null,
        checks: Array.isArray(initDoc?.waveStatus?.gateChoices) ? initDoc.waveStatus.gateChoices : null,
      })}
      <div class="init-side">
        <div class="init-sechead">Projects</div>
        <div class="init-projects">${projectsHtml}</div>
        <div class="init-addrow">
          ${adding ? initAddFormHtml(init) : `<button type="button" class="init-mini init-add" data-init-add="${esc(init.id)}"${blocked ? " disabled" : ""} title="put another worktree on this piece of work - your tier decides whether it asks, and a question names both the tree and the initiative">+ Add a worktree</button>`}
        </div>
      </div>
      ${/* THE NOTE LOG (row 320). Above the Assistants fold, because it is the part of the card a reader comes back
           for: a title and a description say what the work IS, and the notes hold what it LEARNS. It draws the store's
           own fields and nothing else - see initNotesSectionHtml. */ ""}
      ${initNotesSectionHtml(init)}
      ${/* THE LINKS SECTION (row 742), UNDER the note log and folded by default: the references the initiative keeps,
           each with a required kind. Initiative-only - no wave and no queue row draws one. */ ""}
      ${initLinksSectionHtml(init)}
      ${/* THE TWO FOLDS, in the waves lane's own grammar (row 320). A section head with its name, its count and one
           sentence saying what the fold holds, over rows that are cards rather than loose lines. The behaviour is
           untouched: the same data-init-assist-fold / data-init-history-fold attributes, the same aria-expanded, the
           same module sets behind them, the same rows inside - so every press, keyboard path, focus restore and
           repaint answers exactly as it did. */ ""}
      <section class="init-fold init-assistfold" data-init-assist-section="${esc(init.id)}">
        <button type="button" class="init-proj init-foldhead" data-init-assist-fold="${esc(init.id)}" aria-expanded="${assistantsOpen ? "true" : "false"}" title="${assistantsOpen ? "fold" : "unfold"} the assistants that worked on this initiative, newest first - folded, the card stays a map of the work">
          <span class="init-caret" aria-hidden="true">${assistantsOpen ? "▾" : "▸"}</span>
          <span class="init-proj-name">Assistants</span>
          <span class="chip${assistants.length ? "" : " is-zero"}" data-init-assist-count>${assistants.length}</span>
          <span class="as-hint init-foldmeta">${assistants.length ? "who has worked this initiative - recorded when a task is filed on it" : "no assistant has worked this initiative yet"}</span>
        </button>
        ${assistHtml}
      </section>
      <section class="init-fold init-histfold" data-init-hist-section="${esc(init.id)}">
        <button type="button" class="init-proj init-foldhead" data-init-history-fold="${esc(init.id)}" aria-expanded="${historyOpen ? "true" : "false"}" title="${historyOpen ? "fold" : "unfold"} the history of this initiative: every attach, detach, create and edit, with the actor and the time - the record a removal is judged against, and one every tier writes">
          <span class="init-caret" aria-hidden="true">${historyOpen ? "▾" : "▸"}</span>
          <span class="init-proj-name">History</span>
          <span class="chip${history.length ? "" : " is-zero"}" data-init-hist-count>${history.length}</span>
          <span class="as-hint init-foldmeta">${history.length ? `changes to the map, newest first - ${history.length === 1 ? "one line" : `${history.length} lines`}` : "nothing recorded yet"}</span>
        </button>
        ${historyOpen
          ? `<div class="init-history">${
              history.length
                ? history
                    .map((ev) => {
                      const line = wtInitiativeFold.historyLine(ev);
                      return `<div class="init-hist-row" data-init-hist-row="${esc(line.at || "")}" data-init-hist-actor="${esc(line.who)}"><span class="init-hist-dot" aria-hidden="true"></span><span class="init-hist-what"><b class="init-hist-who">${esc(line.who)}</b> ${esc(line.what)}</span><span class="as-hint init-hist-when" title="${esc(line.at || "")}">${line.at ? `${esc(relTime(line.at))} ago` : "no time recorded"}</span></div>`;
                    })
                    .join("")
                : `<div class="as-hint init-hist-none">nothing recorded yet - the first change writes the first line</div>`
            }</div>`
          : ""}
      </section>`
        : ""}
      ${initNoteFor(init.id)}
    </article>`;
  }

  // AN ARCHIVED CARD (row 297, answer 2). The same card shape with the one control that matters: Restore, which puts it
  // back at the number it went away with. No folds, no Add, no Edit and no arrows: an archived initiative is out of the
  // map, and its waves and trees are drawn as counts rather than as a lane because the archive rule only let it go once
  // every wave and task under it was closed. The description is drawn WHOLE in the DOM (the clamp is CSS only), which is
  // what makes the search find a word that appears nowhere in the title.
  function initArchivedCardHtml(init) {
    const blocked = initBlocked();
    const desc = String(init.description || "").trim();
    const archivedWhen = init.archivedAt ? `${relTime(init.archivedAt)} ago` : "";
    const archivedBy = String(init.archivedBy || "");
    const who = archivedBy && archivedBy !== "reader" ? ` by ${archivedBy}` : "";
    return `<article class="as-group init-card is-archived" data-init-archived-card="${esc(init.id)}">
      <div class="init-head">
        <h5 class="init-arch-title">${esc(init.title)}</h5>
        <span class="as-hint init-arch-when" title="${esc(init.archivedAt || "")}">archived${archivedWhen ? ` ${esc(archivedWhen)}` : ""}${esc(who)}</span>
      </div>
      ${desc ? `<p class="init-desc is-arch-desc">${esc(desc)}</p>` : `<p class="init-desc is-empty">no description</p>`}
      <div class="init-chips">
        <span class="chip" title="${init.projectCount} project${init.projectCount === 1 ? "" : "s"} still behind this piece of work">${init.projectCount} project${init.projectCount === 1 ? "" : "s"}</span>
        <span class="chip" title="${init.treeCount} worktree${init.treeCount === 1 ? "" : "s"} still attached - archiving detaches nothing, and Restore returns you to them">${init.treeCount} worktree${init.treeCount === 1 ? "" : "s"}</span>
        ${initTagChipsHtml(init, true)}
        <button type="button" class="init-mini init-restore" data-init-restore="${esc(init.id)}"${blocked ? " disabled" : ""} title="put this initiative back in the active list at the place it was archived from - its worktrees, its waves and its task links are exactly as they were">Restore</button>
      </div>
      ${initNoteFor(init.id)}
    </article>`;
  }

  // THE ARCHIVED VIEW'S SEARCH reads the same rule as the active one (public/core/link-search.js): every term the
  // reader types has to appear in the TITLE or the DESCRIPTION, in any case, a space is AND, and a quoted phrase
  // keeps its space. It is the same matcher with two fields instead of three, not a second word splitter.
  function initArchivedMatches(init, query) {
    const api = initFindApi();
    if (!api) return true;
    const parsed = initFindParsed(query);
    if (!parsed) return true;
    const row = { title: String(init?.title || ""), description: String(init?.description || "") };
    return api.rowMatches(row, parsed, ["title", "description"]);
  }

  // ---- the order in force: entry sorts, a held sequence draws (the reader's ask) ------------------------------------
  // THE SORT RUNS ON ENTRY ONLY. `initHeldOrder` is the id sequence the tab recorded when it was ENTERED (opened,
  // re-opened, refreshed, or switched between the two orders), and every paint after that REPLAYS it: a poll, an edit
  // and a settling task cannot move a card under the reader's hand. The module (public/core/initiative-sort.js) owns
  // the rules - pins first in their own order, then the order in force - and this pane owns only the two events:
  // `initEnter` sorts, `initOrdered` replays.
  let initOrderMode = wtInitiativeSort.DEFAULT_MODE; // what the header says is in force, adopted from the read's orderMode
  let initHeldOrder = []; // the id sequence recorded at entry; empty until the first paint with a document
  let initEntryPending = true; // a tab opened, refreshed or switched: the next paint with a document enters
  let initOrderNote = ""; // the sentence a failed mode save leaves under the switch (empty once a save succeeds)

  // ENTERING SORTS, and it is the ONLY call that does. A document is required (there is nothing to order before the
  // first read answers); the next paint after the read picks it up, because the flag is left standing.
  function initEnter() {
    const list = Array.isArray(initDoc?.initiatives) ? initDoc.initiatives : [];
    initHeldOrder = wtInitiativeSort.entryIds(list);
    initEntryPending = false;
  }

  // WHAT THE PANE DRAWS, in the reader's order: pins first (the live flags), then the held entry sequence or the
  // stored position. Handed the list the search and the tag filter have already narrowed, so a filtered set keeps its
  // pinned cards first and pages its own result from page one.
  function initOrdered(rows) {
    return wtInitiativeSort.compose({ list: rows, mode: initOrderMode, ids: initHeldOrder });
  }

  // THE READ IS THE ONE AUTHOR OF THE MODE. The document carries it (`orderMode`), so a tab opened before another
  // browser moved the switch adopts the new one and re-enters - and a mode saved under a DIFFERENT tab is not a
  // reason to re-sort the list under the reader.
  function initOrderAdopt(doc) {
    const mode = wtInitiativeSort.modeOf(doc?.orderMode?.id);
    if (mode === initOrderMode) return;
    initOrderMode = mode;
    initEntryPending = true;
  }

  // THE HEADER'S SWITCH. Two buttons, one pressed: the reader can always read which order is in force without
  // hovering, and each title carries what that order does on entry and to an arrow press.
  function initOrderSwitchHtml() {
    const mode = wtInitiativeSort.modeOf(initOrderMode);
    const modes = Array.isArray(initDoc?.orderMode?.modes) && initDoc.orderMode.modes.length ? initDoc.orderMode.modes : wtInitiativeSort.MODES;
    return `<div class="init-seg init-orderseg" role="group" aria-label="the order the active list is drawn in">
            ${modes
              .map(
                (row) =>
                  `<button type="button" class="init-view" data-init-ordermode="${esc(row.id)}" aria-pressed="${row.id === mode ? "true" : "false"}" title="${esc(row.hint || "")}">${esc(row.label)}</button>`,
              )
              .join("")}
          </div>`;
  }

  // THE MODE LINE, under the switch: one sentence saying what the order in force means right now. It is drawn in the
  // active view only (the archived list has no arrows and no entry sort), and it names the pin rule because that is
  // the one thing a reader cannot infer from the order of the cards.
  function initOrderLineHtml() {
    const info = wtInitiativeSort.modeInfo(initOrderMode);
    const pins = (Array.isArray(initDoc?.initiatives) ? initDoc.initiatives : []).filter((i) => i.pinned === true).length;
    const pinLine = pins ? `${pins === 1 ? "1 pinned card keeps" : `${pins} pinned cards keep`} its place at the top` : "pin a card and it stays at the top";
    const failed = initOrderNote ? `<span class="as-ask is-bad init-ordernote" role="alert">${esc(initOrderNote)}</span>` : "";
    return `<span class="as-hint init-orderline" data-init-orderline>${esc(`${info.label}: ${info.hint}`)} - ${esc(pinLine)}</span>${failed}`;
  }

  // SAVING THE MODE. The press is an ENTRY: the list re-sorts at once in the new order (the reader asked for that
  // order), the write goes to the panel's config, and a refusal puts the old mode back rather than leaving the header
  // saying something the file does not.
  async function initOrderModeSave(mode) {
    const want = wtInitiativeSort.modeOf(mode);
    if (want === initOrderMode) return true;
    const before = initOrderMode;
    initOrderMode = want;
    initEnter();
    initPage = 1;
    renderAssistantInitiatives(true);
    try {
      const d = await initPost("/api/settings/initiative-order", { mode: want });
      const saved = wtInitiativeSort.modeOf(d?.mode);
      if (initDoc) initDoc = { ...initDoc, orderMode: { ...(initDoc.orderMode || {}), id: saved, label: d?.orderMode?.label || "", hint: d?.orderMode?.hint || "" } };
      if (saved !== initOrderMode) {
        initOrderMode = saved;
        initEntryPending = true;
      }
      initOrderNote = "";
      return true;
    } catch (err) {
      initOrderMode = before;
      initEntryPending = true;
      initOrderNote = `could not save the order: ${String((err && err.message) || err)} - the list stays ${wtInitiativeSort.modeInfo(before).label}`;
      renderAssistantInitiatives(true);
      return false;
    }
  }

  // ---- the active list's search: ONE field over the title, the description and the tag words -----------------------
  // THE RULE IS THE LINKS TAB'S (public/core/link-search.js), not a second matcher: `parseQuery` turns the box's
  // words into AND'ed terms (a space means AND, double quotes keep a phrase, every term is a case-insensitive
  // substring) and `rowMatches` reads them against the fields named here. What is initiative-shaped is only the
  // RECORD - a card carries tag OBJECTS, so the searchable words are each tag's ident and name, the two strings its
  // chip and tooltip already show. The Links tab defaults to its own four fields; this tab names its three and
  // shares the rule.
  const INIT_FIND_FIELDS = ["title", "description", "tags"];
  const initFindApi = () => globalThis.wtLinkSearch || null;
  function initFindRow(init, tags) {
    const words = (Array.isArray(tags) ? tags : []).map((tag) => `${String(tag?.ident || "")} ${String(tag?.name || "")}`);
    return {
      title: String(init?.title || ""),
      description: String(init?.description || ""),
      tags: words.join(" "),
    };
  }
  // The query is parsed ONCE per paint, not once per card: the box's text is the same for every row it filters.
  let initFindParsedOf = { text: null, parsed: null };
  function initFindParsed(query) {
    const api = initFindApi();
    if (!api) return null;
    const text = String(query == null ? "" : query);
    if (initFindParsedOf.text === text && initFindParsedOf.parsed) return initFindParsedOf.parsed;
    initFindParsedOf = { text, parsed: api.parseQuery(text) };
    return initFindParsedOf.parsed;
  }
  function initFindMatch(init, query, tags) {
    const api = initFindApi();
    if (!api) return true;
    const parsed = initFindParsed(query);
    if (!parsed) return true;
    return api.rowMatches(initFindRow(init, tags), parsed, INIT_FIND_FIELDS);
  }
  // THE COUNT BESIDE THE BOX is a result count, not a total: "3 of 12 initiatives" while anything narrows the list,
  // "12 initiatives" at rest - the Links tab's own reading of the same line. A total of zero is its own answer, never
  // "0 of 0". `tagNarrowed` is part of the question (queue row 1580): the tag filter and the search COMPOSE, so a
  // board narrowed by tags alone has to say how many survived, not how many exist.
  function initFindCountText(shown, total, query, tagNarrowed = false) {
    const n = Math.max(0, Number(shown) || 0);
    const all = Math.max(0, Number(total) || 0);
    const noun = `initiative${all === 1 ? "" : "s"}`;
    const narrowed = Boolean(String(query || "").trim()) || Boolean(tagNarrowed);
    return narrowed ? `${n} of ${all} ${noun}` : `${all} ${noun}`;
  }
  // THE FILTERED-EMPTY LIST IS NOT AN EMPTY BOARD. The cards exist and one narrowing - the search, the tag filter,
  // or both - is hiding them; the sentence names WHICH and where the word was looked for, and the way back is on the
  // block rather than in a hint. The tag-only case keeps its own block (data-init-tagempty) because it has its own
  // verified wording; this one is drawn whenever a query is the thing that left nothing.
  function initFindEmptyHtml({ query = "", tagLabel = "", total = 0, tagFiltering = false } = {}) {
    const q = String(query || "").trim();
    const n = Math.max(0, Number(total) || 0);
    const cards = `${n} active initiative${n === 1 ? "" : "s"}`;
    const hides = `the search is hiding ${n === 1 ? "it" : "them"}`;
    const both = tagFiltering ? ", together with the tag filter" : "";
    return `<div class="as-empty init-empty" data-init-findempty>
        <h5>${esc(`no active initiative matches "${q}"${tagFiltering && tagLabel ? ` and carries ${tagLabel}` : ""}`)}</h5>
        <p class="init-empty-copy">${esc(`${cards} ${n === 1 ? "exists" : "exist"} - ${hides}${both}. The search reads titles, descriptions and tags, case-insensitively: a space means every word has to be there, and double quotes keep a phrase together.`)}</p>
        <div class="as-actions"><button type="button" data-init-findclear>Clear the search</button>${tagFiltering ? `<button type="button" data-init-tagclear>Clear the tag filter</button>` : ""}</div>
      </div>`;
  }

  // ---- what the view draws, and its page (row 888) ----------------------------------------------------------------
  // ONE COMPOSITION for the paint AND the reorder: the search, then the tag filter, over the array the server answered.
  // The reorder reads this to find the page the moved card landed on; a second, private filter there could name a page
  // the cards under it are not on. `activePlaces` is each card's REAL index in the unfiltered list, which is the arrow
  // fallback the search row (890) promised: a hidden card above it must not make a ctrl move ambiguous.
  function initShownOf(doc = initDoc) {
    const list = Array.isArray(doc?.initiatives) ? doc.initiatives : [];
    const archivedAll = Array.isArray(doc?.archived) ? doc.archived : [];
    const tagSel = initTagSelected();
    const tagFiltering = initTagFilterActive();
    const tagMatch = (init) => !tagFiltering || wtInitiativeFold.tagFilterMatch(init.tagIds, tagSel, initTagMode);
    const findNarrowed = Boolean(String(initQuery || "").trim());
    const findMatch = (init) => initFindMatch(init, initQuery, initTagsFor(init));
    const activeShown = initOrdered(list.filter(tagMatch).filter(findMatch));
    const activePlaces = new Map(list.map((init, at) => [init, at]));
    const archivedShown = archivedAll.filter((init) => initArchivedMatches(init, initSearch) && tagMatch(init));
    return { list, archivedAll, tagFiltering, findNarrowed, activeShown, activePlaces, archivedShown };
  }

  // THE PAGER (row 888). One line directly above the cards, ten cards a page over the set the pane is DRAWING, with the
  // range in words ("11-20 of 24") and both ends DISABLED rather than missing, so the bar keeps its height at the ends.
  // It is drawn only when the filtered set needs more than one page: a pager over nine cards is furniture, and the row
  // above already says how many are showing. Prev and Next are the whole control - a ctrl move to the top lands on
  // page one by itself, so the reader never has to walk back to it.
  function initPagerHtml({ page = 1, total = 0 } = {}) {
    const pages = wtInitiativePages.pageCount(total);
    if (pages <= 1) return "";
    const at = wtInitiativePages.clampPage(page, total);
    const { from, to } = wtInitiativePages.pageRange(at, total);
    const prevFrom = Math.max(1, from - wtInitiativePages.PAGE_SIZE);
    const nextTo = Math.min(total, to + wtInitiativePages.PAGE_SIZE);
    return `<div class="init-pager" data-init-pager role="group" aria-label="page the initiative cards, ${wtInitiativePages.PAGE_SIZE} a page - it pages the list the search and the tag filter are showing">
        <button type="button" class="init-page" data-init-page="prev"${at <= 1 ? " disabled" : ""} aria-label="the previous page of initiatives" title="${esc(at <= 1 ? "this is the first page" : `the previous page - cards ${prevFrom} to ${from - 1}`)}">Prev</button>
        <span class="init-page-pos" data-init-pagepos>Page ${at} of ${pages} <span class="as-hint">${from}-${to} of ${total}</span></span>
        <button type="button" class="init-page" data-init-page="next"${at >= pages ? " disabled" : ""} aria-label="the next page of initiatives" title="${esc(at >= pages ? "this is the last page" : `the next page - cards ${to + 1} to ${nextTo}`)}">Next</button>
      </div>`;
  }

  // ---- the board's tags: the chips a card draws, the filter row and the registry editor ---------------------------
  // THE REGISTRY RIDES THE PANE'S ONE READ (GET /api/initiatives -> `tags`), so nothing here fetches it separately: a
  // tag write answers the registry alone (routes/initiatives.js), which is enough to repaint every chip because a card
  // stores ids. The words, the colour and the caps are read from `initDoc.tags` every time, never copied into a card.
  const initTagRegistry = () => (Array.isArray(initDoc?.tags?.tags) ? initDoc.tags.tags : []);
  const initTagCaps = () => (initDoc?.tags?.caps && typeof initDoc.tags.caps === "object" ? initDoc.tags.caps : {});
  const initTagPalette = () => (Array.isArray(initDoc?.tags?.palette) ? initDoc.tags.palette : []);
  const initTagById = (id) => initTagRegistry().find((t) => t.id === String(id || "")) || null;
  const initTagName = (tag) => String(tag?.name || tag?.ident || "");

  // SAVED TWICE, on a press only. localStorage is the durable half; the query is the shareable half and is edited in
  // place with replaceState (never pushState: every toggle would fill the back button, and the pane is one page).
  //
  // THE KEYSTROKE PATH IS DEBOUNCED (queue row 1580): every keystroke in the search box now writes the composed state,
  // and a browser that rate-limits history calls must not see a hundred of them while the reader types. A press
  // (a tag toggle, Clear, the x) still saves at once.
  let initFilterSaveTimer = 0;
  function initFilterSaveSoon() {
    if (initFilterSaveTimer) clearTimeout(initFilterSaveTimer);
    initFilterSaveTimer = setTimeout(() => {
      initFilterSaveTimer = 0;
      initTagFilterSave();
    }, 250);
  }
  function initTagFilterSave() {
    try {
      localStorage.setItem(
        INIT_TAG_FILTER_KEY,
        JSON.stringify(initTagSel === null ? { all: true, mode: initTagMode } : { all: false, mode: initTagMode, tags: [...initTagSel] }),
      );
    } catch {
      /* a browser with storage off still filters; it just forgets */
    }
    try {
      const q = wtInitiativeFold.tagFilterQuery({ tags: initTagSel === null ? null : [...initTagSel], mode: initTagMode });
      const params = new URLSearchParams(location.search);
      params.delete("initTags");
      params.delete("initTagMode");
      for (const [k, v] of new URLSearchParams(q)) params.set(k, v);
      // THE SEARCH TRAVELS WITH THE TAG FILTER: the composed narrowing is the state the URL carries, and either
      // control cleared writes only its own half.
      params.delete("initFind");
      if (String(initQuery || "").trim()) params.set("initFind", initQuery);
      const search = params.toString();
      history.replaceState(history.state, "", `${location.pathname}${search ? `?${search}` : ""}${location.hash || ""}`);
    } catch {
      /* a browser that refuses history still filters; the reload falls back to localStorage */
    }
  }

  // THE TAGS A CARD CARRIES, resolved in the REGISTRY's order so two cards list their chips the same way. An id the
  // registry does not hold draws nothing: a store hand-edited past its registry is read forgivingly, not painted as a
  // chip with no word on it.
  function initTagsFor(init) {
    const ids = Array.isArray(init?.tagIds) ? init.tagIds : [];
    if (!ids.length) return [];
    const byId = new Map(initTagRegistry().map((t) => [t.id, t]));
    return ids.map((id) => byId.get(id)).filter(Boolean);
  }

  // WHAT THE FILTER HAS PRESSED, as ids. `null` is every tag pressed - and a stale id (a tag deleted in another tab,
  // or a URL from before the registry changed) is DROPPED here rather than narrowing the list to nothing.
  function initTagSelected() {
    const all = initTagRegistry().map((t) => t.id);
    if (initTagSel === null) return all;
    return all.filter((id) => initTagSel.has(id));
  }

  // IS THE FILTER NARROWING ANYTHING? Two states narrow and nothing else does:
  //   * `all` mode with any tag pressed - a card must carry EVERY one of them, so even "all pressed" is a real
  //     question (and with a single tag in the registry, "all" still means "carry that tag", untagged cards out);
  //   * `any` mode with some tags unpressed.
  // The rest state - every tag pressed, matching any - is NO filter: it is the default the row opens on, and the board
  // it draws is the whole board, untagged cards included. Clear's enabled state reads this same answer, so the button
  // and the filter cannot disagree about whether anything is being narrowed.
  function initTagFilterActive() {
    const all = initTagRegistry();
    const sel = initTagSelected();
    if (!sel.length) return false;
    if (initTagMode === "all") return true;
    return sel.length !== all.length;
  }

  // WHAT THE FILTER IS SHOWING, in the reader's words, for the empty state and the "showing N of M" line: the idents
  // they pressed and the mode between them, never a count of ids.
  function initTagSelectionLabel() {
    const sel = initTagSelected().map((id) => initTagById(id)?.ident || id);
    if (!sel.length) return "no tag";
    const list = sel.length <= 4 ? sel.join(", ") : `${sel.slice(0, 4).join(", ")} and ${sel.length - 4} more`;
    return `${initTagMode === "all" ? "all of" : "any of"} ${list}`;
  }

  function initTagToggle(id) {
    const all = initTagRegistry().map((t) => t.id);
    const cur = initTagSel === null ? new Set(all) : new Set(all.filter((x) => initTagSel.has(x)));
    if (cur.has(id)) cur.delete(id);
    else cur.add(id);
    initTagSel = cur;
    initTagFilterSave();
  }

  // ONE WRITE, ONE ANSWER: the registry the route answers is adopted without re-reading the board, because nothing a
  // tag write changes lives on a card - the cards hold ids, and the registry is what gives them their words.
  async function initTagPost(method, body) {
    const r = await apiFetch(
      "/api/initiatives/tags",
      { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
      { timeoutMs: 12000 },
    );
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || `HTTP ${r.status}`), { data: d, status: r.status });
    return d;
  }
  function adoptInitTags(d) {
    const reg = d && d.registry && typeof d.registry === "object" ? d.registry : d && Array.isArray(d.tags) ? d : null;
    if (!reg || !initDoc) return;
    initDoc = { ...initDoc, tags: { ...reg, at: reg.at || new Date().toISOString() } };
    initReadAt = Date.now();
    initErr = "";
    initFailCount = 0;
    initRetryAt = 0;
    initRetryWaitMs = 0;
    initCacheWrite(initDoc);
  }
  function setInitTagStatus(key, text, bad = false, extra = null) {
    if (!text) {
      initTagStatus.delete(key);
      return;
    }
    initTagStatus.set(key, { text: String(text), bad, ...(extra || {}) });
  }

  async function initTagCreate() {
    if (initTagBusy.has("new")) return;
    initTagBusy.add("new");
    try {
      const d = await initTagPost("POST", {
        ident: initTagDraft.ident,
        name: initTagDraft.name,
        description: initTagDraft.description,
        color: initTagDraft.color || undefined,
      });
      adoptInitTags(d);
      initTagDraft = { ident: "", name: "", description: "", color: "" };
      setInitTagStatus("new", `added "${d.tag?.ident || ""}" (${String(d.tag?.name || "")}) - it is on the filter row now, pressed like every other tag`, false);
    } catch (err) {
      setInitTagStatus("new", String((err && err.message) || err), true);
    } finally {
      initTagBusy.delete("new");
    }
    renderAssistantInitiatives(true);
  }

  async function initTagRenameSave(id) {
    const draft = initTagEdit.get(id);
    if (!draft || initTagBusy.has(id)) return;
    initTagBusy.add(id);
    try {
      const d = await initTagPost("PATCH", { id, ident: draft.ident, name: draft.name, description: draft.description, color: draft.color });
      adoptInitTags(d);
      initTagEdit.delete(id);
      setInitTagStatus(id, d.changed === false ? "nothing changed - the tag already reads that way" : `renamed - every card and every saved filter follows ("${String(d.tag?.ident || "")}")`, false);
    } catch (err) {
      setInitTagStatus(id, String((err && err.message) || err), true);
    } finally {
      initTagBusy.delete(id);
    }
    renderAssistantInitiatives(true);
  }

  // DELETE ASKS THE SERVER FIRST, AND THE SERVER ASKS THE READER. A tag on live cards answers 409 with the count and
  // the titles (lib/initiative-tags.js); that sentence is drawn on the row with a "Delete anyway (N)" control, and
  // only that control sends `confirm`. A tag on nothing deletes on the first press.
  async function initTagDelete(id, confirm = false) {
    if (initTagBusy.has(id)) return;
    initTagBusy.add(id);
    try {
      const d = await initTagPost("DELETE", { id, confirm: Boolean(confirm) });
      adoptInitTags(d);
      initTagEdit.delete(id);
      initTagStatus.delete(id);
      const n = Number(d.carried) || 0;
      setInitTagStatus("new", `deleted "${String(d.deleted?.ident || "")}"${n ? ` - taken off ${n} initiative${n === 1 ? "" : "s"}` : " - no initiative carried it"}`, false);
      if (initTagSel !== null && initTagSel.delete(id)) initTagFilterSave();
    } catch (err) {
      const data = (err && err.data) || {};
      if (data.refused === "carried" && Number(data.carried)) {
        setInitTagStatus(id, String((err && err.message) || err), true, { confirm: true, count: Number(data.carried) });
      } else {
        setInitTagStatus(id, String((err && err.message) || err), true);
      }
    } finally {
      initTagBusy.delete(id);
    }
    renderAssistantInitiatives(true);
  }

  // A tag chip, and the row that holds the rest. `.init-tag` IS NOT `.chip`: a tag is a word about the work and a
  // count is a fact about its scale, so the tag chip carries its own class, its registry colour and a tighter radius
  // and reads as a different species beside "3 projects" - which is the whole point of putting them in one row.
  function initTagChipHtml(tag, extra = "") {
    const color = String(tag.color || "slate");
    const desc = String(tag.description || "").trim();
    const title = `${initTagName(tag)}${desc ? ` - ${desc}` : ""}${extra ? ` (${extra})` : ""}`;
    return `<span class="init-tag init-tag-${esc(color)}" data-init-tag="${esc(tag.id)}" title="${esc(title)}">${esc(tag.ident)}</span>`;
  }

  // THE CARD'S TAGS, drawn AFTER the "#N waves" status chip. The first three, then one +N chip for the rest: on the
  // expanded card the +N unfolds the rest into a second row under the facts, and on the folded title card the same
  // press opens the card AND the rest - a +N on a title card that only set a flag nobody can see would read as broken.
  function initTagChipsHtml(init, open) {
    const tags = initTagsFor(init);
    if (!tags.length) return "";
    const id = String(init.id || "");
    const win = wtInitiativeFold.tagChips(tags, wtInitiativeFold.TAG_CHIP_FIRST);
    const moreOpen = initTagsMore.has(id) && Boolean(open);
    const head = win.head.map((t) => initTagChipHtml(t)).join("");
    const restTitle = win.rest.map((t) => initTagName(t)).join(", ");
    const more = win.hidden
      ? `<button type="button" class="init-tag-more" data-init-tags-more="${esc(id)}" aria-expanded="${moreOpen ? "true" : "false"}" title="${esc(
          moreOpen
            ? `fold the rest back into +${win.hidden}`
            : `the other ${win.hidden} tag${win.hidden === 1 ? "" : "s"} - ${restTitle}${open ? "" : " (this also opens the card)"}`,
        )}">+${win.hidden}</button>`
      : "";
    const rest = moreOpen
      ? `<span class="init-tags-rest" data-init-tags-rest="${esc(id)}">${win.rest.map((t) => initTagChipHtml(t)).join("")}</span>`
      : "";
    return `${head}${more}${rest}`;
  }

  // THE TAG FILTER ROW (the pane's top): one toggle per registry tag, the any/all switch beside them, a visible Clear
  // and the way into the registry editor. Every tag is pressed by default, so the row at rest says "all of them" and
  // the board under it is the whole map. The row is drawn whether or not a tag exists - an empty board is where the
  // reader learns the feature is there.
  function initTagFilterRowHtml() {
    if (!initDoc?.tags || typeof initDoc.tags !== "object") return "";
    const tags = initTagRegistry();
    const unreadable = initDoc.tags.readable === false;
    const sel = new Set(initTagSelected());
    const active = initTagFilterActive();
    const toggles = tags
      .map((t) => {
        const on = sel.has(t.id);
        const desc = String(t.description || "").trim();
        return `<button type="button" class="init-tag init-tag-${esc(String(t.color || "slate"))}${on ? " is-on" : " is-off"}" data-init-tagtoggle="${esc(t.id)}" aria-pressed="${on ? "true" : "false"}" title="${esc(
          `${on ? "showing" : "hiding"} the initiatives tagged ${initTagName(t)}${desc ? ` (${desc})` : ""} - every tag starts pressed`,
        )}">${esc(t.ident)}</button>`;
      })
      .join("");
    const modeHtml = `<span class="init-seg init-tagmode" role="group" aria-label="a card must carry any of the pressed tags, or all of them">
        <button type="button" class="init-view init-tagmode-btn" data-init-tagmode="any" aria-pressed="${initTagMode === "any" ? "true" : "false"}" title="a card is shown when it carries ANY of the pressed tags">any</button>
        <button type="button" class="init-view init-tagmode-btn" data-init-tagmode="all" aria-pressed="${initTagMode === "all" ? "true" : "false"}" title="a card is shown only when it carries EVERY pressed tag">all</button>
      </span>`;
    const storeline = unreadable
      ? `<span class="as-hint init-tagbar-bad">the tag registry cannot be read: ${esc(initDoc.tags.error || "")} - filtering is off, and nothing about tags may be written</span>`
      : tags.length
        ? ""
        : `<span class="as-hint">no tags yet - Manage tags adds the first one</span>`;
    return `<div class="init-tagbar" data-init-tagbar>
        <span class="init-tagbar-label" title="the board's tags - an initiative carries an id, so renaming a tag follows every card">Tags</span>
        <div class="init-tagtoggles" role="group" aria-label="filter the initiatives by tag - every tag starts pressed; press one to narrow the list to the cards carrying it">
          ${toggles}
          ${storeline}
        </div>
        ${tags.length ? modeHtml : ""}
        <button type="button" class="init-mini init-tag-clear" data-init-tagclear${active ? "" : " disabled"} title="${active ? "press every tag back on and match any of them - the filter row's default" : "every tag is already pressed and matching any - there is nothing to clear"}">Clear</button>
        <button type="button" class="init-mini init-tag-manage" data-init-tagmgr aria-expanded="${initTagMgrOpen ? "true" : "false"}" title="create, rename and delete the board's tags - the reader's to change; an assistant may only apply an existing one">Manage tags</button>
      </div>
      ${initTagMgrOpen ? initTagManagerHtml() : ""}`;
  }

  // ONE FORM for the create row and the one open rename, so the caps, the palette and the sentence beside them cannot
  // disagree between the two. `mode` is "new" or "rename"; `id` is the tag being renamed (or "new").
  function initTagFormHtml(mode, id, draft) {
    const caps = initTagCaps();
    const palette = initTagPalette();
    const key = mode === "new" ? "new" : String(id);
    const identMin = Number(caps.identMin) || 2;
    const identMax = Number(caps.identMax) || 6;
    const nameMax = Number(caps.tagName) || 40;
    const descMax = Number(caps.tagDescription) || 200;
    const attr = (which) => `data-init-tagfield="${which}" data-init-tagform="${esc(key)}"`;
    const colors = palette.length ? palette : [{ id: "slate", label: "slate" }];
    const color = String(draft.color || colors[0].id);
    return `<div class="init-form init-tagform" data-init-tagformbody="${esc(key)}">
        <label class="as-role-caption" for="as-init-tag-ident-${esc(key)}">ident</label>
        <input type="text" id="as-init-tag-ident-${esc(key)}" ${attr("ident")} maxlength="${identMax}" spellcheck="false" autocomplete="off" value="${esc(draft.ident || "")}" placeholder="${esc("SSO".slice(0, identMax))}">
        <label class="as-role-caption" for="as-init-tag-name-${esc(key)}">name</label>
        <input type="text" id="as-init-tag-name-${esc(key)}" ${attr("name")} maxlength="${nameMax}" spellcheck="false" autocomplete="off" value="${esc(draft.name || "")}" placeholder="single sign-on migration">
        <label class="as-role-caption" for="as-init-tag-desc-${esc(key)}">description</label>
        <input type="text" id="as-init-tag-desc-${esc(key)}" ${attr("description")} maxlength="${descMax}" spellcheck="false" autocomplete="off" value="${esc(draft.description || "")}" placeholder="what this tag means (optional)">
        <label class="as-role-caption" for="as-init-tag-color-${esc(key)}">colour</label>
        <select id="as-init-tag-color-${esc(key)}" ${attr("color")}>${colors
          .map((c) => `<option value="${esc(c.id)}"${color === c.id ? " selected" : ""}>${esc(c.label)}</option>`)
          .join("")}</select>
        <div class="as-actions">
          <button type="button" class="primary" data-init-tagsave="${esc(key)}" data-init-tagsavemode="${mode}"${initTagBusy.has(key) ? " disabled" : ""}>${mode === "new" ? "Add tag" : "Save tag"}</button>
          ${mode === "rename" ? `<button type="button" data-init-tagcancel="${esc(key)}">Cancel</button>` : ""}
          <span class="as-hint">${identMin}-${identMax} letters or digits, unique whatever the case; the name is at most ${nameMax} characters and the description ${descMax}</span>
        </div>
      </div>`;
  }

  // THE REGISTRY EDITOR: every tag with its chip, its full name and its description, one Rename (which unfolds the
  // form above) and one Delete; then the create form. A refusal is drawn on the row it belongs to, and the confirmed
  // delete's count is on its own control - the reader sees what the press costs before making it.
  function initTagManagerHtml() {
    const tags = initTagRegistry();
    const rows = tags
      .map((t) => {
        const id = String(t.id);
        const editing = initTagEdit.get(id);
        const status = initTagStatus.get(id);
        return `<div class="init-tagrow" data-init-tagrow="${esc(id)}">
            ${initTagChipHtml(t)}
            <span class="init-tagname">${esc(initTagName(t))}</span>
            <span class="as-hint init-tagdesc">${esc(String(t.description || "").trim() || "no description")}</span>
            ${
              editing
                ? initTagFormHtml("rename", id, editing)
                : `<span class="init-tagrow-acts"><button type="button" class="init-mini" data-init-tagrename="${esc(id)}"${initTagBusy.has(id) ? " disabled" : ""}>Rename</button><button type="button" class="init-mini" data-init-tagdelete="${esc(id)}"${initTagBusy.has(id) ? " disabled" : ""}>Delete</button></span>`
            }
            ${
              status
                ? `<div class="as-ask init-tagask${status.bad ? " is-bad" : ""}" role="status">${esc(status.text)}${
                    status.confirm
                      ? ` <button type="button" class="init-mini init-tag-force" data-init-tagdeleteforce="${esc(id)}">Delete anyway (${Number(status.count) || 0})</button>`
                      : ""
                  }</div>`
                : ""
            }
          </div>`;
      })
      .join("");
    const formStatus = initTagStatus.get("new");
    return `<div class="init-tagmgr" data-init-tagmgr-body>
        <p class="as-hint init-tagmgr-hint">The board's tags. An initiative carries an id and never a word, so renaming a tag here follows every card and every saved filter in one write; deleting one is refused while a card carries it unless you confirm, and the confirm names the count. Assistants may apply an existing tag and may not create, rename or delete one.</p>
        <div class="init-tagmgr-list">${rows || `<div class="as-hint init-tagmgr-none">no tag exists yet - the form below makes the first one</div>`}</div>
        ${initTagFormHtml("new", "new", initTagDraft)}
        ${formStatus ? `<div class="as-ask init-tagask${formStatus.bad ? " is-bad" : ""}" role="status">${esc(formStatus.text)}</div>` : ""}
      </div>`;
  }

  // THE APPLY PICKER, inside the edit form: one button per registry tag, pressed or not, and the draft's Set is what
  // Save sends as `tagIds`. A tag deleted in another tab between this form opening and the press is refused BY NAME by
  // the update route, which is why nothing here filters the draft against a registry it read a moment ago.
  function initTagPickerHtml() {
    const tags = initTagRegistry();
    if (!tags.length) {
      return `<div class="as-hint init-tagpick-empty">no tags yet - Manage tags in the filter row adds the first one, and then it can be applied here</div>`;
    }
    const picked = initDraft.editTagIds instanceof Set ? initDraft.editTagIds : new Set();
    return `<div class="init-tagpick" role="group" aria-label="the tags this initiative carries - a press applies or removes one, and Save writes them">${tags
      .map((t) => {
        const on = picked.has(t.id);
        return `<button type="button" class="init-tag init-tag-${esc(String(t.color || "slate"))}${on ? " is-on" : " is-off"}" data-init-tagpick="${esc(t.id)}" aria-pressed="${on ? "true" : "false"}" title="${esc(`${on ? "remove" : "apply"} ${initTagName(t)}`)}">${esc(t.ident)}</button>`;
      })
      .join("")}</div>`;
  }

  function initTyping() {
    const el = document.activeElement;
    if (!el || !el.closest || !el.closest("#as-initiatives")) return false;
    return el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.isContentEditable;
  }

  // THE TAB KEEPS ITSELF CURRENT. A snapshot does not always repaint this pane (the rail's own render is driven by the
  // assistant's state, not by this tab), so a read triggered only from a render would leave the card showing a doc
  // fetched before the worktree scan filled in its branches. One timer, re-armed after every paint, holds the read at
  // the same four seconds: the pane is a view of a store that other surfaces write, and it must not go stale while it
  // is the thing on screen.
  let initTimer = null;
  function scheduleInitRefresh() {
    clearTimeout(initTimer);
    // A held pane is asked when its wait ends, not four seconds after it: the gap is the healthy cadence, and the wait
    // is a floor over it, so the retry a reader waits for is not late by a poll.
    const wait = Math.max(INIT_READ_GAP_MS, initRetryAt - Date.now());
    initTimer = setTimeout(() => {
      if (assistantStateHome().assistantView.assistant !== "initiatives") return;
      if (initTyping()) return scheduleInitRefresh();
      void loadInitiatives();
    }, wait);
  }

  // FOCUS SURVIVES THE FOUR-SECOND REPAINT. The pane is rebuilt from a read on a timer, so a keyboard user who has
  // tabbed to a fold loses it every few seconds and the ring blinks out mid-task. The control is remembered by its
  // own data attribute (each one names the initiative, the fold or the tree it acts on), then found again by value in
  // the new markup and focused without scrolling. Inputs are already protected by initTyping(), so a caret is never
  // rebuilt; this is for the buttons a keyboard reaches.
  const INIT_FOCUS_ATTRS = [
    "data-init-card-toggle", "data-init-fold", "data-init-desc-fold", "data-init-assist-fold", "data-init-task-fold",
    "data-init-history-fold", "data-init-add", "data-init-edit", "data-init-move", "data-init-open", "data-init-new",
    "data-init-refresh", "data-init-task-card", "data-init-tasks-more", "data-init-assistant", "data-init-prompt", "data-init-create",
    "data-init-save", "data-init-cancel", "data-init-field", "data-init-about", "data-init-density",
    "data-init-up", "data-init-down", "data-init-archive", "data-init-restore", "data-init-filter", "data-init-search",
    "data-init-find", "data-init-findclear", "data-init-pin", "data-init-ordermode",
    "data-init-notesave", "data-init-noteeditsave", "data-init-noteedit", "data-init-notedel", "data-init-notecancel",
    "data-init-notes-fold",
    // The links section (row 742): its fold, its Add and Save/Cancel, each row's Edit and Delete, and the two arrows -
    // every control a keyboard reaches keeps its ring across the four-second repaint.
    "data-init-links-fold", "data-init-linksave", "data-init-linkeditsave", "data-init-linkcancel", "data-init-linkedit",
    "data-init-linkdel", "data-init-linkup", "data-init-linkdown", "data-init-linkfield", "data-init-linkkind",
    "data-init-linkaddpress",
    // The tag row, the card's +N chip, the apply picker and the registry editor: a keyboard user pressing one of these
    // keeps the ring when the four-second repaint rebuilds the pane, exactly as the folds above do.
    "data-init-tagtoggle", "data-init-tagmode", "data-init-tagclear", "data-init-tagmgr", "data-init-tags-more",
    "data-init-tagrename", "data-init-tagdelete", "data-init-tagdeleteforce", "data-init-tagsave", "data-init-tagcancel",
    "data-init-tagpick", "data-init-tagfield",
  ];
  let initKeyboardModality = false;
  document.addEventListener("keydown", (e) => {
    if (e.key === "Tab" || e.key === "Enter" || e.key === " ") initKeyboardModality = true;
  }, true);
  document.addEventListener("pointerdown", () => { initKeyboardModality = false; }, true);
  function initFocusToken(host) {
    const el = document.activeElement;
    if (!el || !host.contains(el)) return null;
    for (const attr of INIT_FOCUS_ATTRS) {
      if (el.hasAttribute(attr)) return { attr, value: el.getAttribute(attr), keyboard: initKeyboardModality };
    }
    return el.id ? { id: el.id, keyboard: initKeyboardModality } : null;
  }
  function restoreInitFocus(host, token) {
    if (!token) return;
    const target = token.attr
      ? [...host.querySelectorAll(`[${token.attr}]`)].find((n) => n.getAttribute(token.attr) === token.value)
      : document.getElementById(token.id);
    if (!target || target === document.activeElement) return;
    target.focus({ preventScroll: true });
    // A script focus after a rebuild does not always paint `:focus-visible` in Chromium even when the reader reached
    // the control with Tab. The token knows the last input was the keyboard, so the ring is re-applied for exactly as
    // long as that control keeps focus, and the next Tab paints its own.
    if (!token.keyboard) return;
    target.classList.add("init-focus-restored");
    target.addEventListener("blur", () => target.classList.remove("init-focus-restored"), { once: true });
  }

  // THE READER'S PLACE IS A CARD, NOT A NUMBER. The messages pane keeps the plain scrollTop across its rebuild
  // (renderAssistantMessages, `keepScroll`), and that is enough there: a message list only ever grows at its foot.
  // This pane's content changes ABOVE the reader - a task row is filed or retires out of an open fold, a relative
  // stamp crosses a minute and rewraps a line, a wave lands - and a scrollTop held fixed under that shows up as the
  // reader's rows sliding one line per poll. So the scroller is captured together with the first card at the top edge
  // of its box, and the scroll is put back where that card sits now: the content above may move, the reader does not.
  //
  // Three states are kept as they are rather than corrected: a reader at the very top keeps the top (a new
  // initiative appears above the list, where they are looking), a reader at the foot stays at the foot (they are
  // following the newest), and a row the pass removed falls back to the old number.
  //
  // THE ANCHOR IS A CARD, and only a card. A card's `data-init-card` is its initiative's id, unique in the pane; the
  // rows inside one (`data-init-assistant-row`, `data-init-hist-row`) carry an assistant's or a time's raw value, which
  // repeats under every card that has one, so resolving those back after a rebuild finds a DIFFERENT row - measured,
  // that mistake moved the pane 1315 px. A card's own top is also the honest thing to hold: a change inside the card
  // the reader is looking at belongs in their view, and a change in any card above it moves the top that is being
  // held, which is what the correction takes out.
  function initScrollerOf(host) {
    if (!host) return null;
    if (host.scrollHeight > host.clientHeight + 1) return host;
    const body = host.closest(".as-body");
    if (body && body.scrollHeight > body.clientHeight + 1) return body;
    return host;
  }
  // A FOLD PRESS HOLDS ITS OWN HEAD, NOT THE FOOT. The restore below keeps a reader who is at the foot at the foot
  // (its atBottom branch), and that is right for a poll: the newest row arrives where they are looking. It is wrong for
  // a fold pressed near the foot - unfolding inserts content BELOW the pressed header, the rebuild parks the pane at
  // its new end, and the header under the reader's pointer slides up and away from it. So a fold press captures the
  // pressed header and its top within the scroller's box, and the restore puts THAT back, overriding the foot rule for
  // exactly that press. A press is a person pointing at a line, and that line stays under the pointer.
  //
  // The eight attributes are every expandable the tab draws: a card's own title row, a project row, the notes, the
  // assistants, one assistant's tasks, the history, the description's show more and the tasks' one-more-slice. A key
  // is unique in the pane by construction - a project's is its initiative and project name, a task fold's is its
  // initiative and assistant, and every other is the initiative's id - so resolving it by attribute after the
  // innerHTML write finds the node the rebuild drew for the same fold, not a neighbour's.
  const INIT_FOLD_ATTRS = [
    "data-init-card-toggle",
    "data-init-fold",
    "data-init-notes-fold",
    "data-init-links-fold",
    "data-init-linkaddpress",
    "data-init-assist-fold",
    "data-init-task-fold",
    "data-init-history-fold",
    "data-init-desc-fold",
    "data-init-tasks-more",
  ];
  let initFoldHold = null; // { attr, value, top } - the head a fold press is holding, and its top in the scroller's box
  function holdInitFoldHeader(el) {
    initFoldHold = null;
    const host = as$("as-initiatives");
    const scroller = initScrollerOf(host);
    if (!el || !scroller || !host || !host.contains(el)) return;
    const attr = INIT_FOLD_ATTRS.find((a) => el.hasAttribute(a));
    if (!attr) return;
    initFoldHold = {
      attr,
      value: String(el.getAttribute(attr) || ""),
      top: el.getBoundingClientRect().top - scroller.getBoundingClientRect().top,
    };
  }
  function captureInitScroll(host) {
    const scroller = initScrollerOf(host);
    if (!scroller) return null;
    const box = scroller.getBoundingClientRect();
    const top = scroller.scrollTop;
    const cards = [...host.querySelectorAll(".init-card")];
    const pick = (starts) =>
      cards.find((c) => {
        const r = c.getBoundingClientRect();
        if (r.bottom <= box.top + 1) return false; // wholly above the reader's view
        if (starts && r.top < box.top - 1) return false; // straddles the top edge: its top is above the reader's view
        return true;
      }) || null;
    // The first card that STARTS inside the view, not the one straddling its top edge: when the change is inside that
    // straddling card (an open fold on the card above the reader) its own top does not move, and the correction would
    // read as zero while every card below it shifted.
    const card = pick(true) || pick(false);
    // A PANE THAT FITS ITS BOX IS NOT A PANE THE READER SCROLLED TO THE BOTTOM, and the numbers cannot tell the
    // two apart: scrollTop 0 in a 845/845 pane reads exactly like a reader parked on the last line of one, and
    // `scrollHeight - clientHeight - top < 2` is TRUE for both. The difference is whether there was anything to
    // scroll at all, so the slack is measured HERE, before the change, and carried with the rest: only a pane that
    // already had slack can be at its bottom, and a pane with none is pinned to its TOP - which is where its reader
    // is looking, at the first card.
    //
    // Measured before this line existed (row 278, the Initiatives pane): at 845 of 845 the first card opened, the
    // pane became 1504/845 and landed at scrollTop 659 - its END - pushing the card the reader had just opened off
    // the top of the view. The same pane measured 721/721 -> 1224/721 at scrollTop 503, and 745/745 -> 1053/745 at
    // scrollTop 308, at two rail widths.
    const slack = scroller.scrollHeight - scroller.clientHeight;
    const overflows = slack > 1;
    return {
      scroller,
      top,
      card: card ? { id: card.getAttribute("data-init-card"), dy: card.getBoundingClientRect().top - box.top } : null,
      fits: !overflows,
      atTop: top <= 0.5,
      atBottom: overflows && slack - top < 2,
    };
  }
  function restoreInitScroll(keep) {
    // THE HELD HEAD IS TAKEN HERE WHATEVER HAPPENS BELOW, so a press whose node the rebuild did not draw cannot leave
    // a hold behind for the next poll's restore to consume.
    const held = initFoldHold;
    initFoldHold = null;
    if (!keep || !keep.scroller || !keep.scroller.isConnected) return;
    const { scroller } = keep;
    // THE PRESSED HEAD WINS OVER THE FOOT (see holdInitFoldHeader). The distance from the head's top to the scroller's
    // own top is the held fact: the rebuild changes the content under it, so the correction is whatever scroll makes
    // that distance read again what it read at the press. The clamp keeps the write inside the pane's own range.
    if (held) {
      const head = [...scroller.querySelectorAll(`[${held.attr}]`)].find((n) => n.getAttribute(held.attr) === held.value) || null;
      if (head) {
        const now = head.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        const shift = now - held.top;
        if (Math.abs(shift) >= 0.5) {
          const range = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          scroller.scrollTop = Math.max(0, Math.min(range, scroller.scrollTop + shift));
        }
        return;
      }
    }
    if (keep.atBottom) {
      scroller.scrollTop = scroller.scrollHeight;
      return;
    }
    // A pane that did not overflow before the change was never scrolled anywhere: its reader is at the top of its
    // content, so the growth lands BELOW what they are reading and the pane stays on its first line. This is the
    // branch row 278 is about - the old `atBottom` test swallowed these panes and took them to the end above.
    if (keep.fits) {
      scroller.scrollTop = 0;
      return;
    }
    if (keep.atTop) {
      scroller.scrollTop = 0;
      return;
    }
    if (keep.card) {
      const el = [...scroller.querySelectorAll(".init-card")].find((n) => n.getAttribute("data-init-card") === keep.card.id) || null;
      if (el) {
        const now = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        const shift = now - keep.card.dy;
        // A sub-pixel difference is rounding, not a move: writing it back would be a scroll event for nothing.
        if (Math.abs(shift) < 0.5) return;
        scroller.scrollTop = scroller.scrollTop + shift;
        return;
      }
    }
    scroller.scrollTop = keep.top;
  }

  function renderAssistantInitiatives(force = false) {
    const host = as$("as-initiatives");
    if (!host) return;
    // The pane is rebuilt on every snapshot; a caret in one of its boxes means the reader is writing, and a repaint
    // would take the sentence with it. The drafts above paint the words back when the render does run, and an action
    // the reader just pressed (force) paints at once - a button is never protected, only a box being typed in.
    if (!force && initTyping()) return;
    // THE STALE READ IS RE-ARMED HERE, AND IT IS GATED BY THE BACKOFF. A render that finds the pane held starts
    // nothing: the failure already scheduled the next attempt, and this branch starting one on every repaint is the
    // loop this pane was measured in (row 279). A healthy pane is unchanged - same gap, same read.
    //
    // ONE LINE, NOT TWO BRANCHES. `initReadAt` is 0 until a read answers, so "there is no document yet" is exactly
    // "older than the gap", and a pane whose first read failed rides the same wait as one that had a map on screen:
    // the reason line beside it promises a retry, and this is the line that makes the promise true.
    if (!initLoading && !initHeld() && Date.now() - initReadAt > INIT_READ_GAP_MS) void loadInitiatives();
    if (!initDoc) {
      initMarkup = "";
      host.innerHTML = initErr
        ? `<div class="as-empty">could not read the initiatives: ${esc(initErr)}${esc(initRetryReason("Try again"))}</div><div class="as-actions"><button type="button" data-init-refresh>Try again</button></div>`
        : `<div class="as-empty">reading the initiatives…</div>`;
      return;
    }
    // THE ORDER IN FORCE IS DECIDED BEFORE THE LIST IS COMPOSED, and entry is the only moment that sorts: a tab that
    // was just opened (or refreshed, or switched) records the store's order now; every later paint replays it, so a
    // poll, an edit or a settling task cannot move a card under the reader's hand.
    initOrderAdopt(initDoc);
    if (initEntryPending) initEnter();
    const { list, archivedAll, tagFiltering, findNarrowed, activeShown, activePlaces, archivedShown } = initShownOf();
    const unreadable = initDoc.readable === false;
    // The counts the filter draws come from the arrays the server answered with, so a chip cannot disagree with the
    // list under it. `counts` rides the document too; the arrays are the source and the counts are the same numbers.
    const activeCount = Number.isFinite(Number(initDoc.counts?.active)) ? Number(initDoc.counts.active) : list.length;
    const archivedCount = Number.isFinite(Number(initDoc.counts?.archived)) ? Number(initDoc.counts.archived) : archivedAll.length;
    // What the current view draws: the active cards, or the archived ones that match the search. The archived view
    // never touches the active list, and the active view never draws an archived card - the two are separate arrays on
    // the wire, so an archived initiative cannot leak into a count by being filtered late. The one composition lives in
    // initShownOf above, which the reorder reads too: the search and the tag filter narrow BOTH lists the same way, and
    // the pager below counts the narrowed list rather than the store.
    const showingArchived = initView === "archived";
    // THE PAGE IS OVER THE LIST THIS VIEW IS DRAWING (row 888), never the whole store: a search or a tag filter pages
    // its own results. The clamp runs on every paint, so a poll that archived or deleted cards cannot leave the pane
    // reading a page the list does not have; the reader's own narrowing resets the page in its own handlers.
    const shown = showingArchived ? archivedShown : activeShown;
    // A CARD THIS PAINT IS ABOUT TO LAND (the chart's chip, openInitiativeCard) is pulled onto the page that draws it:
    // the landing runs on this paint's node, so a target on another page would scroll and flash nothing.
    if (initLandId) {
      const landingAt = shown.findIndex((row) => String(row.id) === String(initLandId));
      if (landingAt >= 0) initPage = wtInitiativePages.pageOf(landingAt);
    }
    initPage = wtInitiativePages.clampPage(initPage, shown.length);
    const pageItems = wtInitiativePages.pageSlice(shown, initPage);
    const pagerHtml = initPagerHtml({ page: initPage, total: shown.length });
    const storeLine = unreadable
      ? `<div class="as-ask is-bad" role="alert"><b>The initiative store cannot be read, so nothing may be written.</b> ${esc(initDoc.error || "")} The file is left exactly as it is: fix or move it, then try again.</div>`
      : initDoc.found === false
        ? `<p class="as-help">nothing saved yet - the first initiative creates <span class="mono">${esc(String(initDoc.file || "initiatives.json").split(/[\\/]/).pop())}</span> beside the panel's other state</p>`
        : `<p class="as-help">${activeCount} active initiative${activeCount === 1 ? "" : "s"}${archivedCount ? `, ${archivedCount} archived` : ""} in <span class="mono" title="${esc(initDoc.file || "")}">${esc(String(initDoc.file || "initiatives.json").split(/[\\/]/).pop())}</span></p>`;
    // THE BOARD'S UNFILED COUNT (row 975, R10): the tab's half of the number, read off the document the server folded
    // (`board`, lib/initiative-stats.js) so it cannot mean a different board than the chart behind it. The press
    // filters the table to exactly these trees; `__boardUnfiledOn` is the board's own answer, so the control's
    // aria-pressed says what the table is doing rather than what the last press asked for.
    const board = initDoc.board && Number.isFinite(Number(initDoc.board.unfiled)) ? { unfiled: Number(initDoc.board.unfiled), trees: Number(initDoc.board.trees) || 0 } : null;
    const unfiledOn = typeof window.__boardUnfiledOn === "function" ? window.__boardUnfiledOn() === true : false;
    const boardLine = board
      ? board.unfiled
        ? `${board.unfiled} tree${board.unfiled === 1 ? "" : "s"} on this board ${board.unfiled === 1 ? "is" : "are"} not filed`
        : "every tree on this board is filed"
      : "";
    const newForm = initNewOpen
      ? `<div class="init-form" data-init-newform>
          <label class="as-role-caption" for="as-init-new-title">title</label>
          <input type="text" id="as-init-new-title" data-init-field="newTitle" maxlength="${Number(initDoc.caps?.title) || 120}" spellcheck="false" placeholder="e.g. SSO migration" value="${esc(initDraft.newTitle)}">
          <label class="as-role-caption" for="as-init-new-desc">description</label>
          <textarea class="as-note-box" id="as-init-new-desc" data-init-field="newDesc" rows="3" spellcheck="false" placeholder="what this piece of work is, in a line or two">${esc(initDraft.newDesc)}</textarea>
          <div class="as-actions">
            <button type="button" class="primary" data-init-create${unreadable ? " disabled" : ""}>Create initiative</button>
            <button type="button" data-init-cancel="new">Cancel</button>
            <span class="as-hint">a title is enough; the description can come later</span>
          </div>
          ${initNoteFor("new")}
        </div>`
      : "";
    // AN ALL-ARCHIVED MAP IS NOT AN EMPTY ONE (row 887). The active view draws no card and therefore no arrows, so the
    // block says why the arrows are gone and that an archived record is never counted in a move - otherwise the reader
    // reads "No initiatives yet" over a store that holds several. A genuinely empty store keeps the sentence it had.
    const empty = !showingArchived && !list.length
      ? archivedAll.length
        ? `<div class="as-empty init-empty" data-init-empty>
          <h5>No active initiatives</h5>
          <p class="init-empty-copy">Every initiative is archived (${archivedCount}), and the arrows move the active list only - an archived initiative is never counted in either move. Restore one and it comes back at the place it went away with.</p>
          <div class="as-actions"><button type="button" class="primary" data-init-new="empty"${unreadable ? " disabled" : ""}>New initiative</button></div>
        </div>`
        : `<div class="as-empty init-empty" data-init-empty>
          <h5>No initiatives yet</h5>
          <p class="init-empty-copy">An initiative is a title, a description and the worktrees behind it. One may span several projects and several assistants, and a worktree with none is normal: nothing is enforced.</p>
          <div class="as-actions"><button type="button" class="primary" data-init-new="empty"${unreadable ? " disabled" : ""}>New initiative</button></div>
        </div>`
      : "";
    // THE FILTER HID EVERYTHING, which is not the same fact as no initiatives at all: the cards exist, the row above
    // is narrowing them out, and the one thing the reader needs is the way back. It names what is being shown ("any of
    // SSO, DMR") rather than "no results", because the second reads as an empty board. A QUERY IS ITS OWN EMPTY BLOCK
    // (row 890, `initFindEmptyHtml`), drawn below when the search is what left nothing - so the tag-only wording
    // that this pane's verifier pins is unchanged.
    const emptyFiltered = !showingArchived && list.length && !activeShown.length && tagFiltering && !findNarrowed
      ? `<div class="as-empty init-empty" data-init-tagempty>
          <h5>no active initiative carries ${esc(initTagSelectionLabel())}</h5>
          <p class="init-empty-copy">${list.length} active initiative${list.length === 1 ? "" : "s"} exist and the tag filter is hiding ${list.length === 1 ? "it" : "them"} - press a tag back on, switch to any, or clear the filter.</p>
          <div class="as-actions"><button type="button" data-init-tagclear>Clear the tag filter</button></div>
        </div>`
      : "";
    const emptySearched = !showingArchived && list.length && !activeShown.length && findNarrowed
      ? initFindEmptyHtml({ query: initQuery, tagLabel: initTagSelectionLabel(), total: list.length, tagFiltering })
      : "";
    const tier = initDoc.tier && initDoc.tier.id ? initDoc.tier : { id: "all", label: "ask me for everything", hint: "every create, edit, attach and detach waits for your answer" };
    const focusToken = initFocusToken(host);
    // THE SHELL IS A TOOLBAR AND ONE META LINE (round A direction B). The heading and its hint, the reader's four
    // verbs, then what the store holds and who may change it. The one explanatory paragraph keeps its words exactly and
    // moves behind About, which is the whole of round A's first compression: the preamble said a lot before the first
    // initiative, and none of it is lost, it is one press away.
    //
    // THE READ DRAWS NOTHING WHILE IT IS IN FLIGHT, and that is a layout rule, not a wording choice. `.init-meta` is a
    // flex COLUMN with a gap, so a node in it costs its own line box AND the gap whether or not it has a word: an
    // in-flight hint here (this was `reading…`) grows the meta line by one line plus the gap for as long as the read
    // takes, and every initiative card below it is pushed down and snaps back - measured at 16.67 px in both a 640 px
    // and a 340 px dock, with the first card's top moving while the read was in flight. So the span is written ONLY
    // when there is something a reader must see: `read failed: …`. A read that is merely in flight leaves the pane
    // byte-identical to what it already drew, which is also what the `markup !== initMarkup` short-circuit above wants.
    host.dataset.density = initDense ? "compact" : "comfortable";
    const markup = `
      <div class="as-group init-shell">
        <div class="init-toolbar">
          <h4>Initiatives <span class="as-hint">the big pieces of work, and the worktrees behind each one</span></h4>
          <div class="as-actions init-actions">
            <button type="button" data-init-new="head" aria-label="New initiative"${unreadable ? " disabled" : ""}${initNewOpen ? " hidden" : ""}><span class="init-lbl">New initiative</span><span class="init-lbl-xs">New</span></button>
            <button type="button" data-init-refresh title="read the store again - the tab also re-reads after every write and every answered move">Refresh</button>
            <button type="button" data-init-about aria-expanded="${initAboutOpen ? "true" : "false"}" title="what this tab holds, and who may change it - the words the card used to open with">About</button>
            <button type="button" data-init-density aria-pressed="${initDense ? "true" : "false"}" aria-label="Density - compact rows" title="draw the same rows on a tighter 4px rhythm - the type, the contrast and every state role stay identical"><span class="init-lbl init-lbl-density">Compact rows</span><span class="init-lbl-sm">Density</span><span class="init-lbl-xs">Aa</span></button>
          </div>
        </div>
        ${initAboutOpen ? `<div class="init-about" data-init-about-body><p class="as-help">You and the assistants create and edit initiatives; the tier below decides whether a change asks you first. Every change records the actor and the time.</p></div>` : ""}
        <!-- THE VIEW SWITCH AND THE ARCHIVED SEARCH (row 297, answer 2). Two lists, one tab: Active is the map the
             chart counts and the waves drive; Archived is what the reader put away, searchable by a word from a title
             OR a description. The counts are the server's own (its counts field), so a chip cannot disagree with
             the list under it. -->
        <div class="init-views">
          <div class="init-seg" role="group" aria-label="which initiatives the tab draws">
            <button type="button" class="init-view" data-init-filter="active" aria-pressed="${showingArchived ? "false" : "true"}" title="the initiatives still on the map - the ones the chart counts, the waves drive and the arrows move">Active <span class="chip">${activeCount}</span></button>
            <button type="button" class="init-view" data-init-filter="archived" aria-pressed="${showingArchived ? "true" : "false"}" title="the initiatives you put away - searchable by a word from the title or the description, and one press from coming back">Archived <span class="chip">${archivedCount}</span></button>
          </div>
          ${/* THE ORDER SWITCH (the reader's ask): which order the ACTIVE list draws in, pressed and named in the header.
               It is absent from the archived view, which has no arrows, no entry sort and nothing to pin above. */ ""}
          ${showingArchived ? "" : initOrderSwitchHtml()}
          ${showingArchived ? `<input type="search" class="init-search" data-init-search placeholder="search archived titles and descriptions" aria-label="search the archived initiatives - a word from a title or a description finds it" spellcheck="false" autocomplete="off" value="${esc(initSearch)}">` : ""}
        </div>
        ${/* THE ACTIVE LIST'S SEARCH (row 890), above the tag row and above every card: ONE field over the card's
             title, description and tag words, read by the Links tab's own matcher, with the live count and the x.
             The archived view keeps its own box above, because its search reads two fields rather than three and a
             different list, but it calls the same matcher and the same rule. The row is drawn in the active view
             only: switching lists never eats a query. */ ""}
        ${showingArchived ? "" : `<div class="init-searchrow" data-init-findrow>
          <input type="search" class="init-search" data-init-find value="${esc(initQuery)}" spellcheck="false" autocomplete="off" placeholder="search title, description or tags" aria-label="search the initiatives - a word from the title, the description or a tag finds it" title="a case-insensitive search over each card's title, its description, and every tag's ident and name - a space means every word has to be there, and double quotes keep a phrase together">
          <span class="init-searchcount" data-init-findcount title="${esc(`the search reads each card's title, description and tag words, and the tag filter narrows what it matched - ${activeShown.length} of ${list.length} drawn`)}">${esc(initFindCountText(activeShown.length, list.length, initQuery, tagFiltering))}</span>
          <button type="button" class="init-mini init-searchclear" data-init-findclear aria-label="clear the initiative search" title="clear the search - Escape in the box does the same"${findNarrowed ? "" : " disabled"}>✕</button>
        </div>`}
        ${/* THE TAG FILTER ROW, at the top of the pane and above every card: one toggle per tag (all of them pressed at
             rest), the any/all switch beside them, a visible Clear and the way into the registry editor. It sits UNDER
             the Active/Archived switch and composes WITH it and with the archived search rather than replacing either:
             one row, one meaning, whichever list is on screen. */ ""}
        ${initTagFilterRowHtml()}
        <div class="init-meta">
          ${storeLine}
          ${!unreadable && board ? `<button type="button" class="init-mini init-unfiled${unfiledOn ? " is-on" : ""}" data-init-unfiled aria-pressed="${unfiledOn ? "true" : "false"}" title="the trees on this board that no active initiative holds - a press filters the table to exactly them, and a second press shows every row again. The number is GET /api/stats' unfiled count (${board.trees} tree${board.trees === 1 ? "" : "s"} on the board).">${esc(boardLine)}</button>` : ""}
          ${showingArchived ? "" : initOrderLineHtml()}
          <p class="as-help init-tier" data-init-tier="${esc(tier.id)}">Initiative and wave changes: <b>${esc(tier.label)}</b> - ${esc(tier.hint)}. Settings, Board tab changes the level.</p>
          ${initErr ? `<span class="as-hint init-read">read failed: ${esc(initErr)}${esc(initRetryReason())}</span>` : ""}
          ${(tagFiltering || findNarrowed) && !showingArchived && activeShown.length && activeShown.length !== list.length
            ? `<span class="as-hint init-tagcount" data-init-tagcount>showing ${activeShown.length} of ${list.length} active - ${
                findNarrowed
                  ? `the search${tagFiltering ? ` and the tag filter (${esc(initTagSelectionLabel())})` : ""} is narrowing`
                  : `the tag filter is ${esc(initTagSelectionLabel())}`
              }</span>`
            : ""}
        </div>
        ${newForm}
      </div>
      ${empty}
      ${emptyFiltered}
      ${emptySearched}
      ${pagerHtml}
      ${showingArchived
        ? archivedAll.length
          ? archivedShown.length
            ? pageItems.map(initArchivedCardHtml).join("")
            : `<div class="as-empty init-empty" data-init-noarch>nothing archived matches ${esc(initSearch ? `"${initSearch}"` : "")}${initSearch && tagFiltering ? " and " : ""}${tagFiltering ? esc(initTagSelectionLabel()) : ""} - the search reads titles and descriptions, and the tag filter is applied to this list too</div>`
          : `<div class="as-empty init-empty" data-init-noarch>nothing is archived yet - open an initiative and its card carries Archive. A wave or a task that is still open refuses the move; a clean one goes away with its trees, waves and task links untouched, and Restore brings it back to its place.</div>`
        : pageItems.map((init, at) => initCardHtml(init, activePlaces.get(init) ?? at, list.length)).join("")}`;
    // THE READER'S PLACE IS CARRIED ACROSS THE REPAINT, on the ROW they were looking at and not on the old
    // scrollTop. This pane is rebuilt from a poll, and a rebuild is not a no-op for the content above the reader: a
    // task row is filed or retires out of an open fold, a relative stamp crosses a minute and rewraps a line. A
    // scrollTop held fixed under that shows up as the reader's rows sliding one line per poll. The anchor makes the
    // scroll follow the content instead.
    const keepScroll = captureInitScroll(host);
    // AN UNCHANGED PAYLOAD IS NOT REPAINTED. Every input this pane draws is in `markup`, so an identical string is an
    // identical DOM: writing it again would throw away the anchor, the selection and the task-fold nodes this pass is
    // about to reconcile for no gain. The task folds are still reconciled below - that patches rows in place.
    if (markup !== initMarkup) {
      host.innerHTML = markup;
      initMarkup = markup;
      // The markup carries every folded description whole; the paint that folds it to its two lines happens here, in
      // the same task, so no frame is drawn with the wall of text the fold exists to hide.
      paintInitDescriptions(host);
    }
    // The open task folds are filled here, from the document above, RECONCILED against the nodes the last pass drew:
    // a row already on screen is patched where it stands, never rebuilt. The pane repaints on every snapshot, so a
    // rebuild would restart each row every couple of seconds under a reader's eyes.
    paintInitTaskLists(host);
    restoreInitScroll(keepScroll);
    // A PAGE PRESS IS A JUMP TO A NEW FIRST CARD: the anchor captured above names a card the new page may not draw, so
    // the pager the paint placed is put at the pane's reading edge instead. A reorder that lands on another page takes
    // the same path, which is how a ctrl move to the top or the bottom shows the card it moved.
    if (initPageJump) {
      initPageJump = false;
      const scroller = initScrollerOf(host);
      const edge = host.querySelector("[data-init-pager]") || host.querySelector(".init-card");
      if (scroller && edge) {
        const box = scroller.getBoundingClientRect();
        scroller.scrollTop = Math.max(0, Math.round(scroller.scrollTop + edge.getBoundingClientRect().top - box.top));
      }
    }
    restoreInitFocus(host, focusToken);
    // THE CHIP'S LANDING (openInitiativeCard above). Landed HERE, after the paint and the scroll restore, and not in a
    // rAF from the opener: this is the task that placed the card's node, so the scroll and the flash act on the node
    // the reader is looking at rather than on one a repaint is about to replace. A press that arrives before the read
    // leaves `initLandId` set and the render that follows the read lands it - unless the read took longer than the
    // press is worth remembering (INIT_LAND_MS), in which case it is dropped here.
    if (initLandId && (landInitCard(initLandId) || Date.now() - initLandAt > INIT_LAND_MS)) initLandId = "";
    // ...and the Ctrl+U ask, on the same rule: the render that draws the search box focuses it, so a chord pressed
    // before this tab had read the store lands on the node the read's own paint placed rather than on nothing.
    if (initFindPending && (landInitFind() || Date.now() - initFindAt > INIT_FIND_MS)) initFindPending = false;
    scheduleInitRefresh();
  }

  // A worktree LINK: the board's own row, unfolded, scrolled to and flashed. `hotOpenPath` is the page's one "open
  // this row" (it opens the root group, the project and the row's detail), so this does not grow a second opinion
  // about what opening a row means. The scroll and the pulse are the tab's addition: the reader pressed a name in a
  // narrow rail, and the row it names may be far down a long board.
  function openInitiativeTree(project, treePath) {
    const want = initKey(treePath);
    const row =
      assistantStateHome().rows.get(keyOf(project, treePath)) ||
      [...assistantStateHome().rows.values()].find((r) => r.project === project && initKey(r.path) === want) ||
      [...assistantStateHome().rows.values()].find((r) => initKey(r.path) === want);
    if (!row) {
      showBanner("that worktree is no longer on the board - the initiative still counts it; Remove takes it out");
      return false;
    }
    hotOpenPath(row);
    const key = keyOf(row.project, row.path);
    // hotOpenPath opens the project and the row through the page's own render, which may paint on the next frame; the
    // scroll and the pulse wait one frame rather than reading a node the render has not placed yet.
    //
    // THE ROW MAY NOT EXIST YET, AND ONE FRAME IS NOT THE SAME AS DRAWN. hotOpenPath's row press is a lookup of the
    // node the board has drawn for that project, and a board that is still painting (a reload a tick earlier, another
    // project just folded) has no such node: the press found nothing, and the landing then found nothing twice and gave
    // up, so the whole gesture did nothing at all - measured by tools/verify-initiatives-tab.mjs as a press that
    // scrolled nothing, flashed nothing and opened nothing, with the card unchanged behind it. The landing therefore
    // waits for the node (a bounded run of frames) and presses the row ITSELF when hotOpenPath's press could not,
    // which is the same row press the page's own "open this row" makes, read from the page's own `state.expanded`.
    const land = (left = 40) => {
      const tr = rowNode(key);
      if (!tr) {
        if (left > 0) requestAnimationFrame(() => land(left - 1));
        return false;
      }
      if (!assistantStateHome().expanded.has(key)) tr.click();
      // THE ROW GOES UNDER THE BAR, NOT INTO THE MIDDLE. Centring a row needs the page to be long enough BELOW it, and
      // opening the row is exactly what makes the page longer: a scroll taken before the row's detail is painted stops
      // at the page's old end, and the row is left at the viewport's bottom edge - measured by
      // tools/verify-initiatives-tab.mjs as scrollY 495 of a 979px range with the row's top at 877 in a 900px window,
      // flashing and not in view. A row placed just under the sticky bar is wholly in view whatever the detail below it
      // does afterwards. This is the page's own idiom for the same hazard (public/app.js scrollCardUnderBar): place it
      // from the CURRENT rect, then re-assert after the paint and once more after it, because the board repaints on its
      // own clock and the detail it draws shifts the document under the scroll.
      const place = () => {
        const now = rowNode(key);
        if (!now) return false;
        if (typeof programmaticScroll === "function") programmaticScroll();
        const bar = document.querySelector(".topbar");
        const off = (bar?.getBoundingClientRect().height || 0) + 8;
        const want = Math.max(0, window.scrollY + now.getBoundingClientRect().top - off);
        if (Math.abs(want - window.scrollY) > 2) window.scrollTo({ top: want, behavior: "auto" });
        // THE PULSE GOES WITH THE PLACEMENT, ON THE NODE THE PAINT LEFT. Opening the row repaints it, and a repaint
        // re-appends the row node, which DROPS the flash class the pulse put there - measured by
        // tools/verify-initiatives-tab.mjs as a landing whose flash was present at one sample and gone at the next, so
        // the same press flashed or did not depending on when the reader looked. Pulsing where the row is placed keeps
        // the flash on the node that is on screen.
        pulseRow(key);
        return true;
      };
      place();
      requestAnimationFrame(place);
      setTimeout(place, 120);
      setTimeout(place, 420);
      return true;
    };
    land();
    return true;
  }

  // THE CHART'S INITIATIVE CHIP, PRESSED (public/app.js delegates the press - a click, or Enter and Space on the
  // focused chip): this float, on the Initiatives tab, with THAT initiative's card unfolded, scrolled to and flashed
  // once. The chip is one fact about one row; the card is the whole piece of work behind it, so the press is the
  // shortest walk from the board to the map, and it takes the page's one record of where the float is (setView) and
  // the tab's own open book (initOpen) rather than growing a second opinion about either.
  //
  // THE CARD MAY NOT BE DRAWN YET. A press before this tab has ever read the store draws "reading the initiatives…"
  // and there is no node to scroll to or flash, so the id is parked in `initLandId` and renderAssistantInitiatives'
  // own tail lands it - the render that follows the read paints the card and then scrolls and flashes the node that
  // paint placed. A press after a read lands it in the same task. Cleared once it lands, so a later snapshot repaint
  // does not flash the card again under a reader who has moved on.
  let initLandId = "";
  // When the press asked for that landing. A card that arrives long after the press (a store read that failed and was
  // retried a minute later) is not what the reader pressed, so the landing expires rather than flashing a card at
  // somebody who has moved on.
  let initLandAt = 0;
  const INIT_LAND_MS = 20_000;
  const INIT_FLASH = "is-flash";
  // THE READER'S FLASH TIME, not a number of our own. The sheet's `initcardflash` runs at `--flash-ring`, the same
  // variable the board's row flash uses and the one Settings > Board > Flash time writes onto the document root, so the
  // card's flash and the row's flash last exactly as long as the reader asked. 1400 ms is the fallback for a page whose
  // settings paint has not run yet, and it is the only number here: the animation is what draws the highlight.
  const INIT_FLASH_MS = 1400;
  function initFlashMs() {
    try {
      const raw = getComputedStyle(document.documentElement).getPropertyValue("--flash-ring").trim();
      const ms = parseFloat(raw);
      if (Number.isFinite(ms) && ms > 0) return ms;
    } catch {
      /* no computed style (a test harness): the fallback below */
    }
    return INIT_FLASH_MS;
  }
  function flashInitCard(card) {
    // `restartClassAnimation` is the page's own answer to "flash this again": a card that is already flashing has its
    // animation's clock rewound rather than a class removed and re-added for nothing (public/dom.js).
    const prev = card._initFlashEnd;
    if (prev) {
      card.removeEventListener("animationend", prev);
      clearTimeout(card._initFlashT);
    }
    restartClassAnimation(card, INIT_FLASH, "initcardflash");
    // THE CLASS IS TAKEN BACK BY THE ANIMATION ITSELF, which is what makes the flash fade instead of sticking: a class
    // left on the node would be a highlight that outlives the press. The timer is the second line of defence for a
    // card whose animation never starts or never ends (reduced motion, a tab in the background, a repaint that
    // replaced the node mid-flash) - either way the next press starts from a card with no class on it.
    function clear() {
      card.removeEventListener("animationend", onEnd);
      if (card._initFlashEnd === onEnd) card._initFlashEnd = null;
      clearTimeout(card._initFlashT);
      card.classList.remove(INIT_FLASH);
    }
    const onEnd = (ev) => {
      if (ev.target !== card) return; // a child's own animation is not this flash
      clear();
    };
    card._initFlashEnd = onEnd;
    card.addEventListener("animationend", onEnd);
    card._initFlashT = setTimeout(clear, initFlashMs() + 400);
  }
  function landInitCard(id) {
    const card = document.querySelector(`#as-initiatives [data-init-card="${CSS.escape(String(id))}"]`);
    if (!card) return false;
    // THE CARD'S TITLE AT THE PANE'S READING EDGE, and the PANE ALONE MOVES. `scrollIntoView` would be one line, but it
    // scrolls every scrollable ancestor - the board behind the float included - so a press on a chip left the chart's
    // row where the reader was not: measured as a 173px jump of the window on the press that opened this card. So the
    // offset is computed inside the pane's own scroll content and only the pane's scrollTop is written.
    //
    // The TOP edge, not the centre: an open card can be taller than the pane, and centering one puts its title above
    // the reading edge - the reader who pressed a name lands in the middle of a card whose name they cannot see.
    const pane = card.closest(".as-pane");
    if (pane) {
      const delta = card.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
      pane.scrollTop = Math.max(0, Math.round(delta));
    } else {
      // A card outside a pane is not a shape this page draws; scrolling it into view is still better than doing nothing.
      card.scrollIntoView({ block: "start", behavior: "auto" });
    }
    flashInitCard(card);
    return true;
  }
  // THE FORM THE EDIT PRESS JUST OPENED, BROUGHT INTO THE PANE'S VIEW (row 942). Same rule as the card landing above:
  // THE PANE ALONE MOVES, so the board behind the float keeps the row the reader was on. The least movement that
  // shows the whole form is the right one - the form is drawn directly under the Edit/Archive line, so a press that
  // scrolled its top to the reading edge would push the button the reader just pressed out of sight.
  function landInitForm(id) {
    const form = document.querySelector(`#as-initiatives [data-init-editform="${CSS.escape(String(id))}"]`);
    if (!form) return false;
    const box = form.getBoundingClientRect();
    const pane = form.closest(".as-pane");
    if (!pane) {
      // Not a shape this page draws (no pane), and scrolling the page is still better than leaving the form unseen.
      if (box.top < 0 || box.bottom > window.innerHeight) form.scrollIntoView({ block: "nearest", behavior: "auto" });
      return true;
    }
    const top = pane.getBoundingClientRect().top;
    const bottom = top + pane.clientHeight;
    if (box.top < top || box.height >= pane.clientHeight) pane.scrollTop -= Math.ceil(top - box.top);
    else if (box.bottom > bottom) pane.scrollTop += Math.ceil(box.bottom - bottom);
    return true;
  }
  // THE TAB WITH NO CARD TO LAND ON: what the queue row's muted "no initiative" chip presses (queue row 928). One
  // place raises the float and selects the pane, so the two presses below read the same two lines and neither can
  // grow its own idea of where the tab lives. Nothing is scrolled and nothing flashes: there is no card that was
  // asked for, and a flash on whichever card happened to be first would point at work the reader did not choose.
  function openInitiativesTab() {
    const page = assistantStateHome();
    if (!page.assistantOpen) toggleAssistant(true);
    // The chart counts the ACTIVE map, so the tab goes back to that list: a press from a row whose card was filed
    // under Archived would otherwise open a tab that cannot draw the card it was asked for.
    initView = "active";
    setView({ assistant: "initiatives" });
    renderAssistantInitiatives(true);
    return true;
  }
  // CTRL+U FINDS AN INITIATIVE: THE SEARCH BOX IS THE POINT. The chord is this file's own window keydown (beside
  // Ctrl+B), and what it means is the same thing the chart's chip means:
  // raise the float if it is shut, put the ACTIVE map on screen - an archived list keeps its own box and reads two
  // fields rather than three - and leave the caret in [data-init-find] with whatever it held selected, so the next
  // word typed replaces the last search instead of appending to it. Nothing is written to the store and nothing
  // scrolls: focus is taken with preventScroll, and the page under a float that was already open does not move.
  //
  // THE BOX MAY NOT BE DRAWN YET: the ask is parked in `initFindPending` (declared with the tab's state) and the
  // render that follows the read lands it.
  // The live node, focused with its text selected: false when the pane is off screen or has not drawn its box, which
  // is the caller's cue to leave the ask parked.
  function landInitFind() {
    if (assistantStateHome().assistantView?.assistant !== "initiatives") return false;
    const box = as$("as-initiatives")?.querySelector("[data-init-find]");
    if (!box) return false;
    box.focus({ preventScroll: true });
    try {
      box.select();
    } catch {
      /* a browser that refuses the range leaves the caret where it is */
    }
    return document.activeElement === box;
  }

  function openInitiativeFind() {
    const page = assistantStateHome();
    if (!page.assistantOpen) toggleAssistant(true);
    // The chart counts the ACTIVE map and the box Ctrl+U reaches is the active list's; the archived list's search is
    // a different field over different words, so this never lands there.
    initView = "active";
    initFindPending = true;
    initFindAt = Date.now();
    setView({ assistant: "initiatives" });
    renderAssistantInitiatives(true);
    if (landInitFind()) initFindPending = false;
    return true;
  }

  function openInitiativeCard(id) {
    const want = String(id || "").trim();
    if (!want) return false;
    const page = assistantStateHome();
    if (!page.assistantOpen) toggleAssistant(true);
    // The chart counts the ACTIVE map, so the tab goes back to that list: a press from a row whose card was filed
    // under Archived would otherwise open a tab that cannot draw the card it was asked for.
    initView = "active";
    // The open state goes in BEFORE the paint, so the card the reader lands on is the unfolded one rather than a
    // title card that unfolds a frame later.
    initOpen.add(want);
    setView({ assistant: "initiatives" });
    initLandId = want;
    initLandAt = Date.now();
    renderAssistantInitiatives(true);
    return true;
  }

  // An assistant's NAME in the card: that assistant's pane on screen, its Chat selected, and ITS composer holding the
  // reader's question about this initiative - "Question about <the card's title>: " - with the caret after the colon
  // and the space, so the first keystroke continues the sentence. This is the wave lane's owner-chip contract, not a
  // second way to prefill (startAssistantLine): the box is that assistant's own thread box or its intro box, the line
  // is kept as the composer's own draft so a repaint draws it back, and NOTHING is sent.
  //
  // The line REPLACES whatever the box held. A press from another initiative is a new question, and two sentences
  // stacked in one box would be a message nobody wrote; the initiative is named by the title the card shows, never by
  // an id. A card that somehow carries no title still opens the pane and puts the caret in the box - with no invented
  // words in front of the reader.
  function focusInitiativeAssistant(id, thread, title) {
    const own = String(id || "");
    if (!showAssistantPane(own, "chat")) return false;
    const box = chatBoxOf(own, String(thread || ""));
    if (!box) return false;
    const about = String(title == null ? "" : title).trim();
    if (!about) {
      box.scrollIntoView({ block: "center", behavior: "auto" });
      box.focus({ preventScroll: true });
      setCaretOffset(box, readBox(box).length);
      return document.activeElement === box;
    }
    return startAssistantLine(box, `Question about ${about}: `);
  }

  // THE PROMPT BUTTON IN A CARD'S HEAD (queue row 1618). The words, the fill, the sheet and the toast live in
  // public/initiative-prompts.js, which is data-driven from docs/initiative-prompts.json. What this file owns is the
  // three facts the module must never guess:
  //
  //   WHICH CARD the press came from - the button carries the initiative's id, and `init` is handed over as a GETTER
  //     so the fill reads that card as it stands at the press (a re-read may have moved its counts since the sheet
  //     opened), never a neighbouring card's record;
  //   WHO the press goes to - the sheet's chips pick an assistant, and `ioFor` builds the send path for THAT one: its
  //     own chat host, its own thread, its own queue;
  //   THE SEND PATH a typed message takes - `queueOfferedFor`, `queueReplyFromBox`, `sendReply` and
  //     `cancelQueuedReply` are the board's own (public/board/replies/*.js, re-exported on WMApp.replies), so a queued
  //     prompt is the SAME queue the composer's Queue reply button fills and Undo is the queue's own removal. The
  //     branch is asked, never assumed: a live turn draws the Queue reply button and the press queues behind it, an
  //     idle thread takes the message as the next run - and the toast says which one happened.
  function initPromptsIo(assistantId, row) {
    const rec = sessionById(String(assistantId || ""));
    if (!rec) return null;
    const own = String(rec.id);
    const who = String(rec.name || row?.name || own);
    // The assistant's CURRENT thread: the roster's is the one a hard restart rewrites, so it wins over a queue read's
    // copy of the same fact.
    const thread = String(rec.threadId || row?.thread || "");
    const R = (window.WMApp && window.WMApp.replies) || {};
    if (!thread || typeof R.queueOfferedFor !== "function" || typeof R.queueReplyFromBox !== "function" || typeof R.sendReply !== "function") {
      return null;
    }
    return {
      who,
      thread,
      // Pressing a prompt is a request to send, so THIS is where the pane moves: opening the sheet never steals the
      // reader off the Initiatives tab, and the box the words land in is the one on screen when they are written.
      box: () => {
        if (!showAssistantPane(own, "chat")) return null;
        return chatBoxOf(own, thread);
      },
      fill: (text, box) => {
        if (!box) return;
        writeBox(box, text);
        try {
          box.dispatchEvent(new Event("input", { bubbles: true }));
        } catch {
          /* a box with no window still holds the words */
        }
        box.focus({ preventScroll: true });
        setCaretOffset(box, readBox(box).length);
      },
      offersQueue: (box) => R.queueOfferedFor(box),
      queued: () => R.replyQueued(thread),
      queue: (box) => R.queueReplyFromBox(thread, box),
      send: (box) => R.sendReply(thread, null, null, { box }),
      // THE QUEUE'S OWN REMOVAL, the door the ghost row's own x uses - one way out of this queue, never a second. It is
      // the board's page function (public/board/replies/queue.js:452) and NOT one of the four names WMApp.replies
      // publishes, so a reach for `R.cancelQueuedReply` would find nothing and the Undo would remove nothing at all.
      undo: (at) => (typeof cancelQueuedReply === "function" ? cancelQueuedReply(thread, at) : "the queue's removal is not on this page"),
    };
  }

  // The sheet, anchored to the button that was pressed, for the card that button belongs to. `init` is a getter and
  // `roster` is every assistant the panel holds, because the chips offer the whole roster (a fresh initiative has no
  // assistant rows at all). A refusal the module meets - the served file will not read, a template is malformed, the
  // queue will not take the message - is said in the toast AND on the page's own console line, because a sheet that
  // closes on a refusal with nothing else on screen reads as a press that did nothing.
  function openInitPrompts(button) {
    const initId = String(button?.dataset?.initPrompt || "");
    const api = window.wtInitiativePrompts;
    const init = initById(initId);
    if (!api || typeof api.openPromptPopup !== "function") {
      showBanner("those prompts cannot open: public/initiative-prompts.js did not load");
      return false;
    }
    if (!init) {
      showBanner("those prompts cannot open: that initiative is no longer in this read - refresh the tab");
      return false;
    }
    const roster = sessionRecords().map((r) => ({ id: r.id, name: r.name || r.id, threadId: r.threadId || "" }));
    api.openPromptPopup({
      anchor: button,
      init: () => initById(initId) || init,
      roster,
      ioFor: (assistantId, row) => initPromptsIo(assistantId, row),
      onRefused: (why) => console.warn(`panel: initiative prompts - ${why}`),
    });
    return true;
  }

  // All three writes the tab makes, in one place. `action` is add or remove and the tree is the select's value for an
  // add - read from the DOM at the press, because the picker is the reader's choice and a repaint may have moved the
  // draft.
  async function initMove(id, action, treeRaw) {
    const init = initById(id);
    if (!init) return;
    const tree = String(treeRaw || "").trim();
    if (!tree) {
      setInitNote(id, "choose a worktree first - the question names the tree it will move", true);
      renderAssistantInitiatives(true);
      return;
    }
    try {
      const d = await initPost("/api/initiatives/move", { tree, initiative: id, action });
      adoptInitiatives(d);
      const leaf = tree.split(/[\\/]/).pop();
      // 202 is the question, not the move: the store has not changed, and saying "moved" here would be a lie the card
      // in the dock is about to contradict. A 200 with `changed: true` is the level that does not ask, and its own
      // history line is the proof it happened.
      if (d.asked) {
        setInitNote(id, `${d.note || "asked - answer in the dock, bottom right"} (${action === "add" ? `add ${leaf}` : `remove ${leaf}`})`, false, d.id);
      } else if (d.changed === false) {
        setInitNote(id, action === "add" ? "that worktree is already in this initiative" : "that worktree is not in this initiative", false);
      } else {
        setInitNote(id, `${action === "add" ? "attached" : "removed"} ${leaf} - recorded in the history with who did it and when`, false);
      }
      initAddId = "";
      initDraft.addTree = "";
    } catch (err) {
      setInitNote(id, String((err && err.message) || err), true);
    }
    renderAssistantInitiatives(true);
  }

  async function initCreate() {
    const title = String(initDraft.newTitle || "").trim();
    const description = String(initDraft.newDesc || "");
    if (!title) {
      setInitNote("new", "an initiative needs a title - one line saying what the work is", true);
      renderAssistantInitiatives(true);
      return;
    }
    try {
      const d = await initPost("/api/initiatives", { title, description });
      adoptInitiatives(d);
      if (d.asked) {
        // Nothing exists yet: the form keeps its words, so answering the card creates the initiative the reader was
        // writing, and a Deny leaves the draft exactly where it is.
        setInitNote("new", `${d.note || "asked - answer in the dock, bottom right"} (create "${title}")`, false, d.id);
        renderAssistantInitiatives(true);
        return;
      }
      initNewOpen = false;
      initDraft.newTitle = "";
      initDraft.newDesc = "";
      initNotes.delete("new");
      setInitNote(d.initiative?.id || "", "created - Edit changes the words, Add a worktree starts the work", false);
    } catch (err) {
      setInitNote("new", String((err && err.message) || err), true);
    }
    renderAssistantInitiatives(true);
  }

  async function initEditSave(id) {
    const title = String(initDraft.editTitle || "").trim();
    const description = String(initDraft.editDesc || "");
    if (!title) {
      setInitNote(id, "an initiative needs a title - clearing it would leave a piece of work with no name", true);
      renderAssistantInitiatives(true);
      return;
    }
    try {
      // `tagIds` rides the same write: the route validates every id against the registry and refuses an unknown one by
      // name, which is the one way this form can fail on tags (a tag deleted in another tab since it was drawn).
      const d = await initPost("/api/initiatives/update", { id, title, description, tagIds: [...(initDraft.editTagIds instanceof Set ? initDraft.editTagIds : [])] });
      adoptInitiatives(d);
      if (d.asked) {
        setInitNote(id, `${d.note || "asked - answer in the dock, bottom right"} (edit "${title}")`, false, d.id);
      } else {
        initEditId = "";
        setInitNote(id, d.changed === false ? "nothing changed - the words are the same ones" : "saved", false);
      }
    } catch (err) {
      setInitNote(id, String((err && err.message) || err), true);
    }
    renderAssistantInitiatives(true);
  }

  // ---- the order arrows and the archive ----------------------------------------------------------------------------
  // EACH PRESS IS ITS OWN WRITE (row 297, answer 1). The card's arrow sends `to`, the 1-based place it should end at,
  // and adopts the whole document the answer carries - the same lane the next GET would answer - so the tab cannot
  // paint an order the store does not hold. A poll cannot fight the press either: the write drops the server's
  // memoised read and the answer replaces the document the pane draws from.
  //
  // TWO GESTURES ON ONE PAIR OF ARROWS (row 887). A plain press keeps row 297's one step. Ctrl (or Cmd) on Up takes
  // the card to the TOP of the ACTIVE list and Ctrl on Down takes it to the BOTTOM, through the SAME
  // POST /api/initiatives/reorder with `id`, `to` and `by` - no second route. `total` is always the active list, which
  // is the array the route moves, so an archived initiative is never counted in either target (the store keeps its
  // slot and Restore still returns it there). The hint and the press read one rule, so a card cannot promise one move
  // and make another, and a gesture with nothing to do returns the sentence instead of a phantom write.
  function initArrowHint({ up = false, position = 1, total = 0, pinned = false } = {}) {
    // A PINNED CARD NEVER REORDERS, so neither gesture has a target: the sentence says why, and Unpin is the way
    // back to the arrows. It comes first so a pinned card at the top of the block does not claim "already the first".
    if (pinned) return "pinned - a pinned card keeps its place at the top and never reorders; Unpin returns it to the place it held, and its arrows work again";
    const at = Math.max(1, Number(position) || 1);
    const count = Math.max(0, Number(total) || 0);
    if (!count) return "no active initiative to move - every initiative is archived, and an archived one is never counted in a move, so restore one first";
    if (count === 1) return "the only active initiative - a plain press and a Ctrl press would both do nothing; archived initiatives are never counted";
    if (up && at <= 1) return "already the first active initiative - plain up and Ctrl+up (to the top) would both do nothing here";
    if (!up && at >= count) return "already the last active initiative - plain down and Ctrl+down (to the bottom) would both do nothing here";
    return up
      ? "plain press: one place up; Ctrl+press: to the TOP of the list - archived initiatives are never counted in either move"
      : "plain press: one place down; Ctrl+press: to the BOTTOM of the list - archived initiatives are never counted in either move";
  }
  // The press's target, or `to: null` and the sentence the card's note shows. A one-item list and an empty active
  // list both answer the second shape: the move does nothing, and the tab says so rather than looking dead. A pinned
  // card is a third no-op: it has no place in the list to move, so the press answers with the pin's own sentence.
  function initArrowPlan({ up = false, ctrl = false, position = 1, total = 0, pinned = false } = {}) {
    if (pinned) return { to: null, why: initArrowHint({ up, position, total, pinned: true }) };
    const at = Math.max(1, Number(position) || 1);
    const count = Math.max(0, Number(total) || 0);
    if (!count || count === 1) return { to: null, why: initArrowHint({ up, position: at, total: count }) };
    const to = ctrl ? (up ? 1 : count) : up ? at - 1 : at + 1;
    const target = Math.min(Math.max(to, 1), count);
    if (target === at) return { to: null, why: initArrowHint({ up, position: at, total: count }) };
    return { to: target, why: "" };
  }

  async function initReorder(id, to, ctrl = false) {
    const init = initById(id);
    if (!init) return;
    // A POSITIONAL EDIT IN A RECENCY VIEW IS UNDONE BY THE NEXT SORT (the row's own reason), so a move switches the
    // list to by position FIRST - for a ctrl jump and a plain step alike - and says so in the card's note. The switch
    // is a real write on its own: if it is refused the move is not made either, because a card that quietly moved in
    // an order the tab is not drawing would be the defect this rule exists to stop.
    const ctrlMove = Boolean(ctrl);
    const wasRecency = initOrderMode === "recency";
    if (wasRecency) {
      const switched = await initOrderModeSave("position");
      if (!switched) return;
    }
    try {
      // A CTRL MOVE NAMES ITS ACTOR (row 887): the same route and the same 1-based `to`, with `by` on the body so the
      // record's orderBy names the reader for the jump it made. A plain press keeps the body it has always sent.
      const d = await initPost("/api/initiatives/reorder", ctrlMove ? { id, to, by: "reader" } : { id, to });
      adoptInitiatives(d);
      const listed = Array.isArray(d.initiatives) ? d.initiatives.length : 0;
      const where = ctrlMove
        ? Number(d.to) === 1
          ? "the top of the list"
          : Number(d.to) === listed
            ? "the bottom of the list"
            : `position ${d.to}`
        : `position ${d.to}`;
      // WHERE THE CARD LANDED IN THE VIEW THE READER IS LOOKING AT (row 888). The move's numbering is the whole active
      // list's (the route moves that array), but the page is counted over the list this view DRAWS: cards the search or
      // the tag filter hide do not take a place on it. A plain move within the page leaves the page alone; a ctrl move to
      // the top or the bottom, or a plain move off the page's end, takes the pane with it and says which page it landed
      // on. A card the filter hides is named as off-page rather than silently moved out of sight.
      const view = initShownOf();
      const landed = view.activeShown.findIndex((row) => row.id === id);
      const pages = wtInitiativePages.pageCount(view.activeShown.length);
      const wasPage = wtInitiativePages.clampPage(initPage, view.activeShown.length);
      const onPage = landed >= 0 ? wtInitiativePages.pageOf(landed) : 0;
      if (d.changed !== false && onPage) {
        initPage = onPage;
        initPageJump = onPage !== wasPage;
      }
      let note;
      if (d.changed === false) note = "the list is already in that order";
      else if (!onPage) note = `moved to ${where} - saved, but the search or the tag filter is hiding it, so no page of this view draws it`;
      else if (pages > 1) note = `moved to ${where} - saved, on page ${onPage} of ${pages}${onPage !== wasPage ? " (the page it landed on)" : ""}`;
      else note = `moved to ${where} - saved`;
      // THE SWITCH IS SAID OUT LOUD. A reader who pressed an arrow in the by last change view gets the move AND the
      // reason the list is now drawn by position: a positional edit in a recency view is undone by the next sort.
      if (wasRecency && d.changed !== false) note = `${note} - the list is drawn by position now, so the move is not undone by the next entry sort`;
      setInitNote(id, note, false);
    } catch (err) {
      setInitNote(id, String((err && err.message) || err), true);
    }
    renderAssistantInitiatives(true);
  }

  // PIN OR UNPIN, one press, one write (the reader's ask). The card is the reader's bookmark: pinning lifts it into
  // the block at the top without touching its stored position or its modification time, and unpinning puts it back at
  // the place the entry sequence still names. Nothing is re-sorted here - a pin is a press, and the list only sorts
  // when the tab is entered - so the cards above and below stay exactly where the reader is looking.
  async function initPin(id, want) {
    const init = initById(id);
    if (!init) return;
    const pinned = want === undefined ? init.pinned !== true : want === true;
    try {
      const d = await initPost("/api/initiatives/pin", { id, pinned });
      adoptInitiatives(d);
      setInitNote(
        id,
        pinned
          ? `pinned "${init.title}" - it draws above the other cards and keeps the order the pins were made in; Unpin returns it to the place it held`
          : `unpinned "${init.title}" - it is back at the place it held, and its arrows work again`,
        false,
      );
    } catch (err) {
      setInitNote(id, String((err && err.message) || err), true);
    }
    renderAssistantInitiatives(true);
  }

  // ARCHIVE, AND THE REFUSAL THAT NAMES WHAT IS OPEN (row 297, answer 2). A 409 carries the server's own sentence and
  // its `blocked` list; the note under the card repeats the rows by id and title, because "something is open" is a wall
  // and the reader needs to know which card to close. Nothing is written on a refusal: the server checked the store
  // before it answered.
  async function initArchive(id) {
    const init = initById(id);
    if (!init) return;
    try {
      const d = await initPost("/api/initiatives/archive", { id });
      adoptInitiatives(d);
      setInitNote(id, `archived "${init.title}" - it is in the Archived view, and Restore puts it back where it was`, false);
    } catch (err) {
      const blocked = Array.isArray(err?.data?.blocked) ? err.data.blocked : [];
      const names = blocked.map((b) => (b.kind === "wave" ? `wave ${b.id} "${b.title}"` : `#${b.id} "${b.title}"`));
      setInitNote(
        id,
        names.length ? `cannot archive: ${names.join(", ")} ${names.length === 1 ? "is" : "are"} still open - close ${names.length === 1 ? "it" : "them"}, then archive again` : String((err && err.message) || err),
        true,
      );
    }
    renderAssistantInitiatives(true);
  }

  // RESTORE PUTS IT BACK, and the tab follows it: the active view is selected again so the card is where the reader can
  // see it land, and its note names the place it returned to.
  async function initRestore(id) {
    try {
      const d = await initPost("/api/initiatives/restore", { id });
      adoptInitiatives(d);
      // A RESTORED CARD IS A CARD THE LIST DID NOT HOLD AT ENTRY, so the list is entered again: it takes its place by
      // the rule in force (its own modification time, or the position it went away with) instead of landing on top as
      // an unknown id. That is the same "re-entering sorts again from the store" rule, spent on the one press that
      // changes which cards exist.
      initEnter();
      // THE RESTORED CARD'S PAGE (row 888), the same rule a reorder follows: the position it came back to is in the
      // whole active list, and the page is the card's place in the view the reader is about to see.
      const backAt = initShownOf().activeShown.findIndex((row) => row.id === id);
      initPage = backAt >= 0 ? wtInitiativePages.pageOf(backAt) : 1;
      initPageJump = true;
      initView = "active";
      const position = Number(d.restored?.position) > 0 ? Number(d.restored.position) : null;
      setInitNote(id, position ? `restored to position ${position} - its worktrees, waves and task links are intact` : "restored to the active list", false);
    } catch (err) {
      setInitNote(id, String((err && err.message) || err), true);
    }
    renderAssistantInitiatives(true);
  }

  // ---- the wave writer --------------------------------------------------------------------------------------------
  // ONE FORM AT A TIME, ONE WRITE AT A TIME. A wave is authored as the seven fields its record has: the title, both
  // gates, the template and the switch (create adds the position, move names one). Nothing here sends a state, a lane
  // or a member - the server refuses those by name, and the answer's lane is the server's own fold, so the tab cannot
  // paint a wave the store does not hold.
  //
  // A GATE'S PARAMETERS ARE KEPT UNLESS THE READER CHANGES THE CHECK. The one-line form can pick a parameter-free
  // check, but an existing gate may carry a branch or an argv this form cannot draw. Its own check comes back as
  // `undefined` (unchanged, so the parameters survive); a cleared gate comes back as `null`; a different check comes
  // back as `{ check }` and the door validates it.
  function waveGatePost(chosen, base) {
    const want = String(chosen || "").trim();
    const cur = base && typeof base === "object" ? base : null;
    const was = cur && cur.check ? String(cur.check) : "";
    if (!want) return null;
    if (want !== was) return { check: want };
    const params = cur ? Object.keys(cur).filter((key) => key !== "check") : [];
    return params.length ? undefined : { check: was };
  }

  function openWaveForm(initiativeId, mode, wave) {
    waveForm = {
      initiativeId: String(initiativeId || ""),
      mode: mode === "edit" ? "edit" : "add",
      id: wave && wave.id ? String(wave.id) : "",
      title: wave && wave.title ? String(wave.title) : "",
      entry: wave && wave.entryGate && wave.entryGate.check ? String(wave.entryGate.check) : "",
      exit: wave && wave.exitGate && wave.exitGate.check ? String(wave.exitGate.check) : "",
      template: wave && wave.template ? String(wave.template) : "",
      auto: Boolean(wave && wave.auto),
      base: { entry: (wave && wave.entryGate) || null, exit: (wave && wave.exitGate) || null },
      error: "",
    };
    renderAssistantInitiatives(true);
    as$("as-initiatives")?.querySelector(`[data-wave-form="${CSS.escape(String(initiativeId))}"] [data-wave-field="title"]`)?.focus();
  }

  async function waveSave(initiativeId) {
    const f = waveForm;
    if (!f || f.initiativeId !== initiativeId) return;
    const title = String(f.title || "").trim();
    if (!title) {
      f.error = "a wave needs a title - one line saying what this wave is";
      renderAssistantInitiatives(true);
      return;
    }
    const body = {
      initiativeId,
      title,
      auto: f.auto === true,
      template: String(f.template || "").trim() || null,
    };
    const entryGate = waveGatePost(f.entry, f.base?.entry);
    const exitGate = waveGatePost(f.exit, f.base?.exit);
    // `undefined` means "unchanged" and is omitted from the JSON, so a gate with parameters the form cannot draw is
    // left exactly as the record holds it.
    if (entryGate !== undefined) body.entryGate = entryGate;
    if (exitGate !== undefined) body.exitGate = exitGate;
    const editing = f.mode === "edit";
    if (editing) body.id = f.id;
    try {
      const d = await initPost(editing ? "/api/waves/update" : "/api/waves", body);
      if (d.asked) {
        // Nothing was written: the dock holds the question, and the draft stays exactly as typed so answering it
        // creates or edits the wave the reader was writing.
        setInitNote(initiativeId, `${d.note || "asked - answer in the dock, bottom right"} (${editing ? "edit" : "create"} wave "${title}")`, false, d.id);
        renderAssistantInitiatives(true);
        return;
      }
      waveForm = null;
      initReadAt = 0;
      setInitNote(
        initiativeId,
        d.changed === false
          ? `nothing changed - wave "${d.wave?.title || title}" already reads that way`
          : `${editing ? "saved" : "created"} wave "${d.wave?.title || title}" at W${d.wave?.position ?? "?"} - its state is folded from its members, not stored`,
        false,
      );
      await loadInitiatives({ force: true });
    } catch (err) {
      f.error = String((err && err.message) || err);
    }
    renderAssistantInitiatives(true);
  }

  async function waveMove(initiativeId, id, to) {
    try {
      const d = await initPost("/api/waves/move", { initiativeId, id, to });
      if (d.asked) {
        setInitNote(initiativeId, `${d.note || "asked - answer in the dock, bottom right"} (move wave)`, false, d.id);
        renderAssistantInitiatives(true);
        return;
      }
      initReadAt = 0;
      const order = (Array.isArray(d.order) ? d.order : []).map((w) => `W${w.position} ${w.id}`).join(", ");
      setInitNote(initiativeId, d.changed === false ? "the order is already that one" : `reordered - ${order}`, false);
      await loadInitiatives({ force: true });
    } catch (err) {
      setInitNote(initiativeId, String((err && err.message) || err), true);
    }
    renderAssistantInitiatives(true);
  }

  async function waveRemove(initiativeId, id) {
    try {
      const d = await initPost("/api/waves/remove", { initiativeId, id });
      if (d.asked) {
        setInitNote(initiativeId, `${d.note || "asked - answer in the dock, bottom right"} (delete wave)`, false, d.id);
        renderAssistantInitiatives(true);
        return;
      }
      waveForm = null;
      initReadAt = 0;
      const n = Number(d.members) || 0;
      setInitNote(
        initiativeId,
        `deleted wave "${d.wave?.title || id}"${n ? ` - ${n} task row${n === 1 ? "" : "s"} still name it and now belong to no wave` : " - no task row named it"}`,
        false,
      );
      await loadInitiatives({ force: true });
    } catch (err) {
      setInitNote(initiativeId, String((err && err.message) || err), true);
    }
    renderAssistantInitiatives(true);
  }

  // One listener set for the life of the page, on the pane's own host: the cards inside it are rebuilt constantly, and
  // a listener per card would be a listener per snapshot.
  function wireInitiativesPane() {
    const host = as$("as-initiatives");
    if (!host) return;
    host.addEventListener("click", (e) => {
      // WHAT THIS PRESS MEANS comes first, and it is a rule with a test rather than the order of the branches
      // below: the title card folds the initiative, the description's header folds only the description, and every
      // control inside the card - a project fold, a worktree link, an assistant's name, Edit - acts on itself and
      // leaves the card's open state alone. Deciding it here means a control added later cannot start folding cards
      // by accident: it is a button, so it answers for itself.
      const card = e.target && e.target.closest ? e.target.closest("[data-init-card]") : null;
      const head = card ? card.querySelector("[data-init-card-toggle]") : null;
      const cardOpen = String(head?.getAttribute("aria-expanded") || "") === "true";
      // CTRL+CLICK A COLOUR, BEFORE THE PRESS RULE ANSWERS. The title and the dot column are both inside the card's
      // fold button, so without this branch the projects' own gesture would fold the card instead of colouring it.
      // Ctrl (or Cmd) rolls a hue onto THIS initiative by public/core/theme-hue.js - the same chooser and the same
      // storage rule the project heads use - and Shift drops it, which is the projects' Ctrl+Shift+click. A Shift
      // press on a card with no colour is left alone: it is the plain fold it has always been, because there is
      // nothing to drop and a gesture that did nothing would read as a dead card.
      const themeTarget = e.target && e.target.closest ? e.target.closest(".init-title, .init-glyph") : null;
      const themeId = card ? String(card.dataset.initCard || "") : "";
      if (themeTarget && themeId && (e.ctrlKey || e.metaKey || (e.shiftKey && initHues.has(themeId)))) {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) {
          initHues.delete(themeId);
          initHueSave();
          paintInitHue(themeId);
          showBanner(`${initTitleOf(themeId)}: colour cleared`);
        } else {
          const hue = initHueRoll(themeId);
          paintInitHue(themeId);
          showBanner(`${initTitleOf(themeId)}: themed hue ${hue}° - Ctrl+click again for another, Shift+click to clear`);
        }
        return;
      }
      // THE ORDER ARROWS, THE VIEW SWITCH AND THE ARCHIVE (row 297). They answer BEFORE the press rule: the arrows sit
      // inside a card (so the rule would call them "self"), and the view switch and the search sit OUTSIDE every card
      // (the rule calls that "outside" and the handler would stop there). Each arrow sends the 1-based place it should
      // end at, taken from the position the answer carried, and one press is one write.
      const arrow = e.target && e.target.closest ? e.target.closest("[data-init-up], [data-init-down]") : null;
      if (arrow) {
        e.preventDefault();
        const id = String(arrow.dataset.initUp || arrow.dataset.initDown || "");
        const init = initById(id);
        if (!init) return;
        const listed = Array.isArray(initDoc?.initiatives) ? initDoc.initiatives : [];
        const at = Number(init.position) > 0 ? Number(init.position) : listed.findIndex((row) => row.id === id) + 1;
        // CTRL IS THE JUMP (row 887): `total` is the ACTIVE list the route moves, so the top and the bottom it names
        // never count an archived initiative. A gesture with nothing to do writes nothing and says so in the card's
        // note; the plain press keeps row 297's one step and its body.
        const ctrl = Boolean(e.ctrlKey || e.metaKey);
        const plan = initArrowPlan({ up: Boolean(arrow.dataset.initUp), ctrl, position: at, total: listed.length, pinned: init.pinned === true });
        if (plan.to == null) {
          setInitNote(id, plan.why, false);
          renderAssistantInitiatives(true);
          return;
        }
        void initReorder(id, plan.to, ctrl);
        return;
      }
      // THE PIN (the reader's ask), answered before the press rule because it sits inside a card. One press is one
      // write: `pinned` names the state wanted, so a double press cannot toggle twice, and the answer is the whole
      // document the next GET would draw.
      const pinBtn = e.target && e.target.closest ? e.target.closest("[data-init-pin]") : null;
      if (pinBtn) {
        e.preventDefault();
        const id = String(pinBtn.dataset.initPin || "");
        const init = initById(id);
        if (init) void initPin(id, init.pinned !== true);
        return;
      }
      // THE ORDER SWITCH (the reader's ask): the mode is a setting, and the press re-sorts the list at once because a
      // switch of order is an entry. Answered here for the arrows' reason: it sits outside every card.
      const orderBtn = e.target && e.target.closest ? e.target.closest("[data-init-ordermode]") : null;
      if (orderBtn) {
        e.preventDefault();
        void initOrderModeSave(String(orderBtn.dataset.initOrdermode || ""));
        return;
      }
      // THE PAGER (row 888), answered before the press rule for the arrows' reason: it sits outside every card, so the
      // rule would stop at "outside". One press is one page over the list the view is DRAWING - the search and the tag
      // filter have already narrowed it - and the page is clamped here as well as on the paint, so a press that races a
      // poll cannot read a page the list no longer has.
      const pageBtn = e.target && e.target.closest ? e.target.closest("[data-init-page]") : null;
      if (pageBtn) {
        e.preventDefault();
        const shownNow = initShownOf();
        const total = (initView === "archived" ? shownNow.archivedShown : shownNow.activeShown).length;
        const step = String(pageBtn.dataset.initPage || "") === "prev" ? -1 : 1;
        const want = wtInitiativePages.clampPage(initPage + step, total);
        if (want !== initPage) {
          initPage = want;
          initPageJump = true;
          renderAssistantInitiatives(true);
        }
        return;
      }
      // THE BOARD'S UNFILED COUNT (row 975, R10), answered before the press rule for the arrows' reason: it sits
      // outside every card, so the rule would stop at "outside". The press hands the board its own toggle and repaints
      // this pane, so the control's aria-pressed follows the table rather than the last thing the reader asked for.
      const unfiledBtn = e.target && e.target.closest ? e.target.closest("[data-init-unfiled]") : null;
      if (unfiledBtn) {
        e.preventDefault();
        if (typeof window.__boardFilterUnfiled === "function") window.__boardFilterUnfiled();
        renderAssistantInitiatives(true);
        return;
      }
      const viewBtn = e.target && e.target.closest ? e.target.closest("[data-init-filter]") : null;
      if (viewBtn) {
        e.preventDefault();
        const wasArchived = initView === "archived";
        initView = String(viewBtn.dataset.initFilter || "") === "archived" ? "archived" : "active";
        initPage = 1;
        // COMING BACK TO THE ACTIVE LIST IS RE-ENTERING IT (the reader's ask: re-entering sorts again from the store).
        // The archived view has no order of its own to sort, so only the return sets the flag.
        if (wasArchived && initView === "active") initEntryPending = true;
        renderAssistantInitiatives(true);
        return;
      }
      // THE SEARCH'S x (row 890): one press empties the query, repaints the whole active list and puts the caret back
      // in the box, so the next search is typed without reaching for the mouse. Escape in the box does the same.
      const findClear = e.target && e.target.closest ? e.target.closest("[data-init-findclear]") : null;
      if (findClear) {
        e.preventDefault();
        initQuery = "";
        initPage = 1;
        // The tag filter is left exactly as it is, in the page and in the URL: the two controls are independent.
        initTagFilterSave();
        renderAssistantInitiatives(true);
        host.querySelector("[data-init-find]")?.focus({ preventScroll: true });
        return;
      }
      // THE TAG FILTER AND THE REGISTRY EDITOR, answered before the press rule for two reasons that are the arrows':
      // the filter row sits OUTSIDE every card (so the rule would stop at "outside"), while the +N chip and the apply
      // picker sit INSIDE one (so the rule would call them "self" and hand them to a list that knows none of them).
      // Every one of these is a press on the pane, not a write: the writes live in initTagCreate/RenameSave/Delete.
      const nearTag = (sel) => (e.target && e.target.closest ? e.target.closest(sel) : null);
      const tagToggle = nearTag("[data-init-tagtoggle]");
      if (tagToggle) {
        e.preventDefault();
        initTagToggle(String(tagToggle.dataset.initTagtoggle || ""));
        initPage = 1;
        renderAssistantInitiatives(true);
        return;
      }
      const tagModeBtn = nearTag("[data-init-tagmode]");
      if (tagModeBtn) {
        e.preventDefault();
        initTagMode = String(tagModeBtn.dataset.initTagmode || "") === "all" ? "all" : "any";
        initPage = 1;
        initTagFilterSave();
        renderAssistantInitiatives(true);
        return;
      }
      const tagClear = nearTag("[data-init-tagclear]");
      if (tagClear) {
        e.preventDefault();
        // CLEAR IS THE DEFAULT, not an empty selection: every tag pressed, matching any of them. An empty selection
        // would be the other way to show everything and it is the one a reader cannot tell apart from "nothing works".
        initTagSel = null;
        initTagMode = "any";
        initPage = 1;
        initTagFilterSave();
        renderAssistantInitiatives(true);
        return;
      }
      const tagMgr = nearTag("[data-init-tagmgr]");
      if (tagMgr) {
        e.preventDefault();
        initTagMgrOpen = !initTagMgrOpen;
        renderAssistantInitiatives(true);
        return;
      }
      const tagMore = nearTag("[data-init-tags-more]");
      if (tagMore) {
        e.preventDefault();
        const id = String(tagMore.dataset.initTagsMore || "");
        if (initTagsMore.has(id)) {
          initTagsMore.delete(id);
        } else {
          // The rest is listed under the facts row, which only an OPEN card draws: one press on a folded card opens it
          // and the rest together, rather than setting a flag with nothing on screen to show for it.
          initTagsMore.add(id);
          initOpen.add(id);
        }
        renderAssistantInitiatives(true);
        return;
      }
      const tagRename = nearTag("[data-init-tagrename]");
      if (tagRename) {
        e.preventDefault();
        const id = String(tagRename.dataset.initTagrename || "");
        const tag = initTagById(id);
        if (tag) initTagEdit.set(id, { ident: tag.ident, name: tag.name, description: tag.description || "", color: tag.color || "" });
        renderAssistantInitiatives(true);
        const box = as$(`as-init-tag-ident-${id}`);
        if (box) {
          box.focus({ preventScroll: true });
          try {
            box.setSelectionRange(box.value.length, box.value.length);
          } catch {
            /* a browser that refuses the range leaves the caret where it is */
          }
        }
        return;
      }
      const tagDeleteForce = nearTag("[data-init-tagdeleteforce]");
      if (tagDeleteForce) {
        e.preventDefault();
        void initTagDelete(String(tagDeleteForce.dataset.initTagdeleteforce || ""), true);
        return;
      }
      const tagDelete = nearTag("[data-init-tagdelete]");
      if (tagDelete) {
        e.preventDefault();
        void initTagDelete(String(tagDelete.dataset.initTagdelete || ""), false);
        return;
      }
      const tagSaveBtn = nearTag("[data-init-tagsave]");
      if (tagSaveBtn) {
        e.preventDefault();
        const key = String(tagSaveBtn.dataset.initTagsave || "");
        if (String(tagSaveBtn.dataset.initTagsavemode || "") === "rename") void initTagRenameSave(key);
        else void initTagCreate();
        return;
      }
      const tagCancelBtn = nearTag("[data-init-tagcancel]");
      if (tagCancelBtn) {
        e.preventDefault();
        initTagEdit.delete(String(tagCancelBtn.dataset.initTagcancel || ""));
        renderAssistantInitiatives(true);
        return;
      }
      const tagPick = nearTag("[data-init-tagpick]");
      if (tagPick) {
        e.preventDefault();
        const id = String(tagPick.dataset.initTagpick || "");
        if (!(initDraft.editTagIds instanceof Set)) initDraft.editTagIds = new Set();
        if (initDraft.editTagIds.has(id)) initDraft.editTagIds.delete(id);
        else initDraft.editTagIds.add(id);
        renderAssistantInitiatives(true);
        return;
      }
      const restoreBtn = e.target && e.target.closest ? e.target.closest("[data-init-restore]") : null;
      if (restoreBtn) {
        e.preventDefault();
        void initRestore(String(restoreBtn.dataset.initRestore || ""));
        return;
      }
      const archiveBtn = e.target && e.target.closest ? e.target.closest("[data-init-archive]") : null;
      if (archiveBtn) {
        e.preventDefault();
        void initArchive(String(archiveBtn.dataset.initArchive || ""));
        return;
      }
      // THE NOTE LOG'S OWN CONTROLS (row 320). Answered before the press rule for the arrows' reason: every one of
      // them sits INSIDE a card, so the rule would call the press "self" and hand it to a control list that knows
      // nothing about these names. Delete asks once and deletes on the second press, because a note is memory and a
      // delete has no undo in this tab.
      const noteBtn = e.target && e.target.closest ? e.target.closest("[data-init-notesave], [data-init-noteeditsave], [data-init-noteedit], [data-init-notedel], [data-init-notecancel]") : null;
      if (noteBtn) {
        e.preventDefault();
        // TWO SAVES, TWO NAMES. The write box and an open edit form both carry a Save, and they sit in the same card,
        // so one shared attribute would let the write box's press save the edit (and the note the reader typed would
        // never go out). `data-init-noteeditsave` names the row it amends; `data-init-notesave` only ever appends.
        if (noteBtn.dataset.initNoteeditsave) {
          const [editInit, ...editRest] = String(noteBtn.dataset.initNoteeditsave).split("|");
          initNoteEditSave(editInit, editRest.join("|"));
          return;
        }
        if (noteBtn.dataset.initNotesave) {
          void initNoteAdd(String(noteBtn.dataset.initNotesave));
          return;
        }
        if (noteBtn.dataset.initNotecancel) {
          initNoteEditCancel(String(noteBtn.dataset.initNotecancel));
          return;
        }
        if (noteBtn.dataset.initNoteedit) {
          const [initId, ...rest] = String(noteBtn.dataset.initNoteedit).split("|");
          initNoteEditStart(initId, rest.join("|"));
          return;
        }
        const [initId, ...rest] = String(noteBtn.dataset.initNotedel || "").split("|");
        const noteId = rest.join("|");
        if (initNoteArm === noteId) {
          void initNoteDelete(initId, noteId);
          return;
        }
        initNoteArm = noteId;
        renderAssistantInitiatives(true);
        return;
      }
      // THE LINKS SECTION'S CONTROLS (row 742). One block for the six gestures, because they act on the same records
      // and all answer with the same document: Add files a link, a row's Save amends it, Delete asks once, Edit opens
      // the row's form, and the two arrows write the order (the drop handler above writes the same list).
      const linkBtn = e.target && e.target.closest ? e.target.closest("[data-init-linksave], [data-init-linkeditsave], [data-init-linkcancel], [data-init-linkedit], [data-init-linkdel], [data-init-linkup], [data-init-linkdown]") : null;
      if (linkBtn) {
        e.preventDefault();
        if (linkBtn.dataset.initLinksave) {
          void initLinkAdd(String(linkBtn.dataset.initLinksave));
          return;
        }
        if (linkBtn.dataset.initLinkeditsave) {
          const [editInit, ...editRest] = String(linkBtn.dataset.initLinkeditsave).split("|");
          void initLinkEditSave(editInit, editRest.join("|"));
          return;
        }
        if (linkBtn.dataset.initLinkcancel) {
          initLinkEditCancel(String(linkBtn.dataset.initLinkcancel));
          return;
        }
        if (linkBtn.dataset.initLinkedit) {
          const [editInit, ...editRest] = String(linkBtn.dataset.initLinkedit).split("|");
          initLinkEditStart(editInit, editRest.join("|"));
          return;
        }
        if (linkBtn.dataset.initLinkup || linkBtn.dataset.initLinkdown) {
          const up = Boolean(linkBtn.dataset.initLinkup);
          const [moveInit, ...moveRest] = String(up ? linkBtn.dataset.initLinkup : linkBtn.dataset.initLinkdown).split("|");
          initLinkMove(moveInit, moveRest.join("|"), up ? -1 : 1);
          return;
        }
        const [delInit, ...delRest] = String(linkBtn.dataset.initLinkdel || "").split("|");
        const delLinkId = delRest.join("|");
        if (initLinkArm === delLinkId) {
          void initLinkDelete(delInit, delLinkId);
          return;
        }
        initLinkArm = delLinkId;
        renderAssistantInitiatives(true);
        return;
      }
      const kind = wtInitiativeFold.press(e.target, { card, open: cardOpen });
      if (kind === "card") {
        const id = String(card?.dataset.initCard || "");
        if (!id) return;
        // The card's own title row is an expandable like every fold under it: a press at the foot opens the body
        // under the head the reader pressed, and the head stays under the pointer (holdInitFoldHeader).
        holdInitFoldHeader(card.querySelector("[data-init-card-toggle]"));
        if (initOpen.has(id)) initOpen.delete(id);
        else initOpen.add(id);
        renderAssistantInitiatives(true);
        return;
      }
      if (kind === "description") {
        const descFold = e.target.closest("[data-init-desc-fold]");
        const id = String(descFold?.dataset.initDescFold || "");
        if (!id) return;
        holdInitFoldHeader(descFold);
        if (initDescMore.has(id)) initDescMore.delete(id);
        else initDescMore.add(id);
        renderAssistantInitiatives(true);
        return;
      }
      if (kind !== "self") return;
      const el = e.target.closest("[data-init-fold], [data-init-assist-fold], [data-init-task-fold], [data-init-history-fold], [data-init-notes-fold], [data-init-links-fold], [data-init-linkaddpress], [data-init-task-card], [data-init-tasks-more], [data-init-open], [data-init-edit], [data-init-add], [data-init-cancel], [data-init-create], [data-init-save], [data-init-move], [data-init-assistant], [data-init-prompt], [data-init-new], [data-init-refresh], [data-init-about], [data-init-density], [data-wave-add], [data-wave-edit], [data-wave-save], [data-wave-cancel], [data-wave-up], [data-wave-down], [data-wave-del]");
      if (!el) return;
      // THE WAVE'S OWN CONTROLS (public/core/waves-lane.js). Each one posts a record's fields and repaints from the
      // answer's lane, so the words on the card are always the server's fold. Add opens a form; it never creates a
      // default-titled wave (decision 4), and Edit opens the same form with the record's own words.
      if (el.dataset.waveAdd) {
        e.preventDefault();
        openWaveForm(String(el.dataset.waveAdd), "add", null);
        return;
      }
      if (el.dataset.waveCancel) {
        e.preventDefault();
        waveForm = null;
        renderAssistantInitiatives(true);
        return;
      }
      if (el.dataset.waveSave) {
        e.preventDefault();
        void waveSave(String(el.dataset.waveSave));
        return;
      }
      if (el.dataset.waveEdit || el.dataset.waveUp || el.dataset.waveDown || el.dataset.waveDel) {
        e.preventDefault();
        const attr = el.dataset.waveEdit ? "waveEdit" : el.dataset.waveUp ? "waveUp" : el.dataset.waveDown ? "waveDown" : "waveDel";
        const [initiativeId, ...rest] = String(el.dataset[attr] || "").split("|");
        const id = rest.join("|");
        const init = (Array.isArray(initDoc?.initiatives) ? initDoc.initiatives : []).find((row) => String(row.id) === initiativeId) || null;
        const waves = Array.isArray(init?.waves) ? init.waves : [];
        const wave = waves.find((row) => String(row.id) === id) || null;
        if (!wave) {
          setInitNote(initiativeId, "that wave is no longer in this read - refreshing the tab", true);
          initReadAt = 0;
          void loadInitiatives({ force: true }).then(() => renderAssistantInitiatives(true));
          return;
        }
        if (el.dataset.waveEdit) openWaveForm(initiativeId, "edit", wave);
        else if (el.dataset.waveUp) void waveMove(initiativeId, id, Number(wave.position) - 1);
        else if (el.dataset.waveDown) void waveMove(initiativeId, id, Number(wave.position) + 1);
        else void waveRemove(initiativeId, id);
        return;
      }
      // THE TWO SHELL CONTROLS. About shows the one paragraph the card used to open with, word for word; density
      // rewrites ONE attribute on the pane, and the token layer's second block does the rest. Neither touches a store,
      // so both repaint from the document already held rather than asking the server a question.
      if (el.hasAttribute("data-init-about")) {
        initAboutOpen = !initAboutOpen;
        renderAssistantInitiatives(true);
        return;
      }
      if (el.hasAttribute("data-init-density")) {
        initDense = !initDense;
        try {
          localStorage.setItem("wm.initDensity", initDense ? "compact" : "comfortable");
        } catch {
          /* a browser with storage off still gets the setting for this session - it just will not remember it */
        }
        renderAssistantInitiatives(true);
        return;
      }
      // THE QUEUE'S OWN CARD, PRESSED IN THE INITIATIVES TAB. It is the same card the queue draws, in its compact
      // read-only mode, so the press does what the card can no longer do for itself: it opens that task in its REAL
      // queue - the assistant's pane on the queue sub-tab, the row widened into the window, centred in the pane's
      // scroller and flashed - which is the walk the console's `#405` anchors and the chart's owner chips take
      // (`openTaskRef`), not a second set of controls grown inside this tab.
      if (el.hasAttribute("data-init-task-card")) {
        e.preventDefault();
        void openTaskRef(String(el.dataset.initTaskOwn || ""), String(el.dataset.initTaskCard || ""));
        return;
      }
      // ONE MORE SLICE OF THE FOLD. The window is the tab's own (public/core/initiative-fold.js `taskCardWindow`), so
      // this press owes no route: it asks the painter for TASK_CARD_MORE more cards and repaints from the document the
      // pane already holds.
      if (el.dataset.initTasksMore) {
        e.preventDefault();
        const key = String(el.dataset.initTasksMore);
        // One more slice of an assistant's tasks: another expandable that grows DOWNWARD from the pressed control.
        holdInitFoldHeader(el);
        initTaskShown.set(key, (initTaskShown.get(key) || wtInitiativeFold.TASK_CARD_FIRST) + wtInitiativeFold.TASK_CARD_MORE);
        renderAssistantInitiatives(true);
        return;
      }
      if (el.hasAttribute("data-init-open")) {
        e.preventDefault();
        const [project, ...rest] = String(el.dataset.initOpen || "").split("|");
        openInitiativeTree(project, rest.join("|"));
        return;
      }
      if (el.dataset.initFold) {
        const key = String(el.dataset.initFold);
        holdInitFoldHeader(el);
        if (initFolds.has(key)) initFolds.delete(key);
        else initFolds.add(key);
        renderAssistantInitiatives(true);
        return;
      }
      if (el.dataset.initAssistFold) {
        const id = String(el.dataset.initAssistFold);
        holdInitFoldHeader(el);
        if (initAssistOpen.has(id)) initAssistOpen.delete(id);
        else initAssistOpen.add(id);
        renderAssistantInitiatives(true);
        return;
      }
      // ONE ASSISTANT'S TASKS, opened and shut by the reader. The key is the initiative AND the assistant, so a press
      // here never grows or shuts another assistant's list, and the state lives in the module, so the repaint that
      // follows this press (and every snapshot after it) draws the same open fold.
      if (el.dataset.initTaskFold) {
        const key = String(el.dataset.initTaskFold);
        holdInitFoldHeader(el);
        if (initTaskOpen.has(key)) initTaskOpen.delete(key);
        else initTaskOpen.add(key);
        renderAssistantInitiatives(true);
        return;
      }
      if (el.dataset.initHistoryFold) {
        const id = String(el.dataset.initHistoryFold);
        holdInitFoldHeader(el);
        if (initHistoryOpen.has(id)) initHistoryOpen.delete(id);
        else initHistoryOpen.add(id);
        renderAssistantInitiatives(true);
        return;
      }
      // THE NOTES FOLD. The one book is keyed by the initiative, so two cards fold apart; the write is a flip of that
      // entry and nothing else, which is why a note that lands while the log is shut cannot open it. The set holds the
      // OPEN ones - a card first painted is folded, and a press is what puts its log out.
      if (el.dataset.initNotesFold) {
        const id = String(el.dataset.initNotesFold);
        holdInitFoldHeader(el);
        if (initNotesOpen.has(id)) initNotesOpen.delete(id);
        else initNotesOpen.add(id);
        renderAssistantInitiatives(true);
        return;
      }
      // THE LINKS HEAD'S ADD BUTTON (row 831). One press draws the Add form and puts the caret in its title; a second
      // press closes it. Pressed on a folded section, the same press opens the section first - the reader asked to file
      // a link, and a form inside a hidden body would be a press that did nothing. The draft is kept either way.
      if (el.dataset.initLinkaddpress) {
        const id = String(el.dataset.initLinkaddpress);
        holdInitFoldHeader(el);
        initLinksOpen.add(id); // a Set, so this is "make sure the section is open" - pressed while folded, it opens too
        const focus = initLinkAddPress(id);
        renderAssistantInitiatives(true);
        if (focus) initLinkAddTitle(id)?.focus();
        return;
      }
      // THE LINKS FOLD (row 742). A separate book from the notes' for the same reason: two sections, two folds, and a
      // press on one must not open the other. Folded until the reader asks, per initiative.
      if (el.dataset.initLinksFold) {
        const id = String(el.dataset.initLinksFold);
        holdInitFoldHeader(el);
        if (initLinksOpen.has(id)) initLinksOpen.delete(id);
        else initLinksOpen.add(id);
        renderAssistantInitiatives(true);
        return;
      }
      // THE PROMPT BUTTON (queue row 1618). It opens the served list beside the button it was pressed on; nothing is
      // written or sent until one of those prompts is pressed, and the popup names the card the button sat under.
      if (el.dataset.initPrompt) {
        e.preventDefault();
        openInitPrompts(el);
        return;
      }
      if (el.dataset.initAssistant) {
        // The title travels with the press, read from the row it landed on: opening the chat repaints this tab away, so
        // the card's own words are what the line is built from, never a lookup after the fact.
        focusInitiativeAssistant(
          String(el.dataset.initAssistant),
          String(el.dataset.initThread || ""),
          String(el.dataset.initTitle || ""),
        );
        return;
      }
      if (el.dataset.initEdit) {
        const init = initById(String(el.dataset.initEdit));
        if (!init) return;
        // A FOLDED CARD OPENS WITH ITS FORM (row 1138). The pencil is drawn on the title card too, and the form is a
        // row of the open plate - so the press opens the card it is about to edit, or the press would set a state
        // nothing on screen shows.
        initOpen.add(init.id);
        initEditId = init.id;
        initAddId = "";
        initDraft.editTitle = init.title;
        initDraft.editDesc = init.description || "";
        // The tags the card carries NOW, as the edit form's starting selection: Save writes this Set back, so an edit
        // of the words never drops a tag by omission.
        initDraft.editTagIds = new Set(Array.isArray(init.tagIds) ? init.tagIds : []);
        renderAssistantInitiatives(true);
        // The form is drawn under this button, so it lands where the press is; the caret goes into the title without
        // letting the browser's own focus scroll fight the pane-only movement above (row 942).
        landInitForm(init.id);
        as$(`as-init-edit-title-${init.id}`)?.focus({ preventScroll: true });
        return;
      }
      if (el.dataset.initAdd) {
        initAddId = String(el.dataset.initAdd);
        initEditId = "";
        initDraft.addTree = "";
        renderAssistantInitiatives(true);
        return;
      }
      if (el.dataset.initCancel === "new") {
        initNewOpen = false;
        initNotes.delete("new");
        renderAssistantInitiatives(true);
        return;
      }
      if (el.dataset.initCancel === "edit") {
        initEditId = "";
        renderAssistantInitiatives(true);
        return;
      }
      if (el.dataset.initCancel === "add") {
        initAddId = "";
        renderAssistantInitiatives(true);
        return;
      }
      if (el.hasAttribute("data-init-new")) {
        initNewOpen = true;
        initEditId = "";
        initAddId = "";
        renderAssistantInitiatives(true);
        as$("as-init-new-title")?.focus();
        return;
      }
      if (el.hasAttribute("data-init-refresh")) {
        // THE READER'S RETRY NEVER WAITS. The backoff is the pane's patience with a store that is failing; a press is a
        // person saying "now", so it bypasses the wait and asks at once, whether or not the pane is held. The table is
        // cleared first so the press draws the reading placeholder rather than a map the read has not refreshed yet.
        // A REFRESH IS AN ENTRY: the reader is asking for the store's order again, so the next paint sorts.
        initDoc = null;
        initErr = "";
        initReadAt = 0;
        initEntryPending = true;
        void loadInitiatives({ force: true });
        renderAssistantInitiatives(true);
        return;
      }
      if (el.hasAttribute("data-init-create")) {
        void initCreate();
        return;
      }
      if (el.dataset.initSave) {
        void initEditSave(String(el.dataset.initSave));
        return;
      }
      if (el.dataset.initMove) {
        const [id, action, ...rest] = String(el.dataset.initMove).split("|");
        // An add reads the picker at the press; a remove carries its tree in the attribute, so it cannot depend on a
        // select that is not on screen.
        const tree = action === "add" ? String(host.querySelector(`[data-init-addform="${CSS.escape(id)}"] [data-init-field="addTree"]`)?.value || "") : rest.join("|");
        void initMove(id, action, tree);
      }
    });
    // A card is a `role="button"` on a div, so Enter and Space are the press it advertises and the browser will not
    // synthesise one. Only the card itself is answered: a key pressed in the fold's fields inside the card must type,
    // not open a task.
    host.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const card = e.target && e.target.closest ? e.target.closest("[data-init-task-card]") : null;
      if (!card) return;
      e.preventDefault();
      void openTaskRef(String(card.dataset.initTaskOwn || ""), String(card.dataset.initTaskCard || ""));
    });
    // ESCAPE CLEARS THE SEARCH, AND ONLY FROM ITS OWN BOX (row 890). The key is answered when the caret is in the
    // initiative search: the query goes, the list is repainted whole, and the caret stays in the box for the next
    // word. A key pressed in ANOTHER field of this pane - the archived search, a note, a link form, a tag form - is
    // that field's, so this branch never reaches into it. The press is stopped here rather than bubbling to the
    // rail's own Escape, which would close the whole float under a reader who only meant to clear a search.
    host.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const box = e.target && e.target.closest ? e.target.closest("[data-init-find]") : null;
      if (!box || !String(initQuery || "").trim()) return;
      e.preventDefault();
      e.stopPropagation();
      initQuery = "";
      initPage = 1;
      initTagFilterSave();
      renderAssistantInitiatives(true);
      host.querySelector("[data-init-find]")?.focus({ preventScroll: true });
    });
    // The words are kept outside the DOM: a snapshot repaints the card under the caret, and a draft the painter cannot
    // read back would erase what the reader had typed.
    // THE OPEN WAVE FORM'S DRAFT. Typing in it must survive the snapshot repaint, so the value goes into `waveForm`
    // and the repaint draws from there; nothing is sent until Create or Save. A checkbox answers through `change` on
    // some browsers and `input` on others, so both listeners write it and the write is idempotent.
    // THE TAG FORM'S DRAFTS, for the reason every other draft is kept here: a snapshot repaints the form under the
    // caret, and the words have to come back from this book. `key` is "new" for the create form and the tag id for the
    // one open rename, and `which` is the field's own name - the ONE place both the input and the change listener
    // write, so a blur that fires `change` after a `select` cannot put one field's value into another's slot.
    const readTagField = (field) => {
      if (!field) return false;
      const key = String(field.closest("[data-init-tagformbody]")?.dataset.initTagformbody || "");
      const which = String(field.dataset.initTagfield || "");
      if (!key || !which) return false;
      const value = String(field.value ?? "");
      if (key === "new") {
        initTagDraft = { ...initTagDraft, [which]: value };
        return true;
      }
      if (!initTagEdit.has(key)) return false;
      initTagEdit.set(key, { ...initTagEdit.get(key), [which]: value });
      return true;
    };
    const readWaveField = (field) => {
      if (!waveForm || !field) return false;
      const which = String(field.dataset.waveField || "");
      if (which === "title" || which === "entry" || which === "exit" || which === "template") {
        waveForm[which] = String(field.value ?? "");
        return true;
      }
      if (which === "auto") {
        waveForm.auto = Boolean(field.checked);
        return true;
      }
      return false;
    };
    host.addEventListener("input", (e) => {
      // THE ACTIVE LIST'S SEARCH (row 890). Same shape as the archived box below - filter in the page, repaint the
      // list under the box, put the caret back where it was - and a separate branch because the two boxes mean
      // different things and neither may write the other's words. `initTyping()` already holds a poll repaint while
      // the caret is in a field, so a keystroke is never lost between renders.
      const find = e.target && e.target.closest ? e.target.closest("[data-init-find]") : null;
      if (find) {
        initQuery = String(find.value ?? "");
        initPage = 1;
        // The composed narrowing (query AND tag filter) is what the URL carries; the write is debounced, the filter
        // below is immediate.
        initFilterSaveSoon();
        renderAssistantInitiatives(true);
        const again = host.querySelector("[data-init-find]");
        if (again) {
          again.focus({ preventScroll: true });
          try {
            again.setSelectionRange(again.value.length, again.value.length);
          } catch {
            /* a browser that refuses the range leaves the caret where it is */
          }
        }
        return;
      }
      // THE ARCHIVED SEARCH (row 297). It filters in the page, over the document already read, and repaints the list
      // under the box; the box is put back with focus and the caret at the end, because a repaint replaces the input
      // node it was typed into. A poll repaint is already held while a field has the caret (initTyping), so the words
      // are never lost between keystrokes.
      const search = e.target && e.target.closest ? e.target.closest("[data-init-search]") : null;
      if (search) {
        initSearch = String(search.value ?? "");
        initPage = 1;
        renderAssistantInitiatives(true);
        const again = host.querySelector("[data-init-search]");
        if (again) {
          again.focus({ preventScroll: true });
          try {
            again.setSelectionRange(again.value.length, again.value.length);
          } catch {
            /* a browser that refuses the range leaves the caret where it is */
          }
        }
        return;
      }
      if (readWaveField(e.target.closest("[data-wave-field]"))) return;
      // THE NOTE DRAFTS (row 320), kept outside the DOM for the reason the initiative drafts are: a snapshot repaints
      // the card under the caret, and the words have to come back from here. The write box's form key is the
      // initiative, an edit form's is initiative|note, so the two can never write into one another.
      const noteField = e.target.closest("[data-init-notefield]");
      if (noteField) {
        const key = String(noteField.closest("[data-init-noteform]")?.dataset.initNoteform || "");
        const [noteInitId, ...noteRest] = key.split("|");
        const noteId = noteRest.join("|");
        const which = String(noteField.dataset.initNotefield || "");
        const value = String(noteField.value ?? "");
        if (noteInitId && noteId) {
          const edit = initNoteEdit.get(noteInitId);
          if (edit && edit.noteId === noteId) {
            if (which === "editText") edit.text = value;
            else if (which === "editLabel") edit.label = value;
          }
        } else if (noteInitId) {
          const draft = initNoteDraft.get(noteInitId) || { text: "", label: "" };
          if (which === "text") draft.text = value;
          else if (which === "label") draft.label = value;
          initNoteDraft.set(noteInitId, draft);
        }
        return;
      }
      // THE LINK DRAFTS (row 742): the Add form's fields, and the url's DETECTED kind. The detection is a PRE-FILL only
      // - it moves the checked chip while the reader has not chosen one, and the moment they press a chip their choice
      // is kept (`touched`). Nothing here saves: the store's refusal is what guards the write.
      const linkField = e.target.closest ? e.target.closest("[data-init-linkfield]") : null;
      if (linkField) {
        const key = String(linkField.closest("[data-init-linkform]")?.dataset.initLinkform || "");
        const [linkInitId, ...linkRest] = key.split("|");
        const linkId = linkRest.join("|");
        const which = String(linkField.dataset.initLinkfield || "");
        const value = String(linkField.value ?? "");
        if (linkInitId && linkId) {
          const edit = initLinkEdit.get(linkInitId);
          if (edit && edit.linkId === linkId) {
            if (which === "editTitle") edit.title = value;
            else if (which === "editUrl") edit.url = value;
            else if (which === "editDescription") edit.description = value;
          }
        } else if (linkInitId) {
          const draft = initLinkDraft.get(linkInitId) || { title: "", description: "", url: "", kind: "", touched: false };
          if (which === "addTitle") draft.title = value;
          else if (which === "addDescription") draft.description = value;
          else if (which === "addUrl") {
            draft.url = value;
            if (!draft.touched) {
              draft.kind = linkKindOf(value);
              for (const radio of linkField.closest("[data-init-linkform]")?.querySelectorAll("[data-init-linkkind]") || []) {
                radio.checked = radio.value === draft.kind;
              }
            }
          }
          initLinkDraft.set(linkInitId, draft);
        }
        return;
      }
      if (readTagField(e.target.closest("[data-init-tagfield]"))) return;
      const field = e.target.closest("[data-init-field]");
      if (!field) return;
      const which = String(field.dataset.initField || "");
      if (which === "newTitle" || which === "newDesc" || which === "editTitle" || which === "editDesc") initDraft[which] = String(field.value ?? "");
    });
    host.addEventListener("change", (e) => {
      if (readWaveField(e.target.closest("[data-wave-field]"))) return;
      // THE KIND CHIP THE PERSON PRESSED (row 742). A choice here is the confirmation the section asks for: it is kept
      // (`touched`), so a later keystroke in the url cannot quietly move it back to the detector's answer.
      const linkKind = e.target.closest ? e.target.closest("[data-init-linkkind]") : null;
      if (linkKind) {
        const key = String(linkKind.dataset.initLinkkind || "");
        const [linkInitId, ...linkRest] = key.split("|");
        const linkId = linkRest.join("|");
        const kind = String(linkKind.value || "");
        if (linkInitId && linkId) {
          const edit = initLinkEdit.get(linkInitId);
          if (edit && edit.linkId === linkId) edit.kind = kind;
        } else if (linkInitId) {
          const draft = initLinkDraft.get(linkInitId) || { title: "", description: "", url: "", kind: "", touched: false };
          draft.kind = kind;
          draft.touched = true;
          initLinkDraft.set(linkInitId, draft);
        }
        return;
      }
      // The colour picker is a <select>: some browsers answer it through `change` and not `input`, and a text field
      // answers `change` on its blur - so BOTH listeners go through the same reader, which writes the field's OWN name
      // into the draft. Writing `color` from this branch regardless of the field is how a name once became a colour.
      if (readTagField(e.target.closest("[data-init-tagfield]"))) return;
      const field = e.target.closest("[data-init-field]");
      if (field && field.dataset.initField === "addTree") initDraft.addTree = String(field.value ?? "");
    });
    // A RAIL DRAGGED TO ANOTHER WIDTH MOVES THE LINE BREAK, so a folded description is re-cut when the pane's width
    // changes: the text comes back from the book the pass keeps, never from what the last cut left on screen. The
    // guard on the width is what stops the re-cut (which changes the pane's height, not its width) from looping.
    if (typeof ResizeObserver === "function") {
      let seenW = 0;
      new ResizeObserver(() => {
        if (!host.isConnected) return;
        const w = host.clientWidth;
        if (!w || w === seenW) return;
        seenW = w;
        paintInitDescriptions(host);
      }).observe(host);
    }
    // The dock's answer to a move question: the store has moved (or not), so the tab re-reads. The detail carries the
    // question's kind, which is how a push's answer does not cause a read this pane does not need.
    window.addEventListener("wtgui:remote-write-answered", (e) => {
      const kind = String(e?.detail?.kind || "");
      if (kind !== "initiative" && kind !== "wave") return;
      initReadAt = 0;
      if (assistantStateHome().assistantView.assistant === "initiatives") void loadInitiatives({ force: true });
    });
  }

  // ---- end the initiatives tab -----------------------------------------------------------------------------------


  // ---- settings -------------------------------------------------------------------------------

  // WHICH PANE OWNS A KNOB is the SERVER's answer (`state.assistant.settingScope`, from
  // lib/assistant/config.js's SETTINGS_SCOPE), never a copy kept here. A second opinion on the page would drift
  // from the store the first time a knob was added, and a key drawn in both panes is two controls for one value.
  // An unknown key falls to the watchdog pane — the panel-wide side — so a stale page can never draw an
  // assistant's key twice.
  const scopeOfKey = (key) => (assistantStateHome().assistant && assistantStateHome().assistant.settingScope && assistantStateHome().assistant.settingScope[key]) || "watchdog";
  const ownsWatchdog = (key) => scopeOfKey(key) === "watchdog";

  // The assistant's select is built by the board's own option builder (public/app.js), over the shared
  // picker's rows and the one price table: same ids, same order, same price and rating text as the spawn
  // form. Nothing about models is decided here. A saved model the catalogue no longer lists is handed in
  // as an extra row, so it renders checked instead of vanishing under a save.
  function modelOptionsHtml(selected) {
    if (typeof modelOptionHtml !== "function") return `<option value="">(default)</option>`;
    const d = typeof modelsState === "undefined" ? null : modelsState;
    const known = (d?.providers || []).some((p) => (p.models || []).includes(selected));
    const extra = selected && !known ? [{ id: selected, name: `${selected} (not in the catalogue)` }] : [];
    return modelOptionHtml(d, { selected, extra });
  }

  // A saved model the catalogue no longer lists still gets a row in the shared picker — checked, so the list
  // never reads as "nothing is chosen" while a model is in force.
  function assistantModelExtra(value) {
    const id = String(value || "");
    if (!id) return [];
    const d = typeof modelsState === "undefined" ? null : modelsState;
    const known = (d?.providers || []).some((p) => (p.models || []).includes(id));
    return known ? [] : [{ id, name: `${id} (not in the catalogue)` }];
  }

  // Which threshold feeds which rule, and the words the disclosure uses for it: the RULE id is the row that
  // consumes the knob, so a bar cannot be drawn under a rule that does not read it. A rule with no entry has
  // nothing to tune — question, noevidence, collision, interrupted, settle, watch, spawnidle, spawnlost and
  // errorloop are judgement calls, and errorloop shares the loop's "same call" bar rather than owning one.
  // The bounds are the config module's (`pickSettings`), repeated here because the input has to carry them.
  // Two of them (`quietSeconds`, `childQuietSeconds`) are an ASSISTANT's quiet windows rather than the pass's,
  // so the watchdog pane filters them out of the rule it would otherwise draw them under.
  const RULE_THRESHOLDS = {
    loop: [{ key: "repeatLimit", min: 2, max: 12, before: "same call ×", after: "" }],
    quiet: [{ key: "quietSeconds", min: 30, max: 3600, before: "silent for", after: "s" }],
    approval: [{ key: "approvalSeconds", min: 15, max: 3600, before: "approval waiting", after: "s" }],
    // The EXITED rule's bar: how long the card may read EXITED before the wake. 0 is the transition itself; a
    // repair turn on the same thread before the bar takes the failure over and nothing is sent.
    exited: [{ key: "exitedSeconds", min: 0, max: 3600, before: "exited for", after: "s", title: "how long a failed run's card may read EXITED before the assistant is woken — a repair turn on the same thread before then takes it over, and 0 wakes on the transition" }],
    // The queue sweep's failsafe clock: the settle half of the rule needs no bar (a finish is the trigger), so
    // this is the one number the sweep has — how long every run of an assistant may be quiet before its queue is
    // swept anyway. 0 turns the timer off and leaves the settle trigger; the row's title says so, because a zero
    // here reads like a disabled rule otherwise.
    queuesweep: [{ key: "queueIdleMinutes", min: 0, max: 1440, before: "idle for", after: "min", title: "how long every run of an assistant may be quiet before its queue is swept anyway — the settle trigger wakes on a finish, and this is the failsafe for a row nothing will ever settle (a blocker that closed elsewhere, a SPAWN line that never ran). 0 turns the timer off; the settle trigger stays." }],
    context: [{ key: "contextPercent", min: 50, max: 100, before: "context over", after: "%" }],
    repeat: [{ key: "repeatTurns", min: 2, max: 10, before: "same failure ×", after: "", title: "consecutive turns of one thread ending on the same failure before it is reported" }],
    leftover: [{ key: "leftoverMinutes", min: 1, max: 240, before: "leftover work", after: "min", title: "how recently a worker must have finished for work left in its tree to be worth a word" }],
    child: [{ key: "childQuietSeconds", min: 60, max: 3600, before: "child silent", after: "s", title: "a delegated subagent that writes nothing for this long is worth flagging" }],
  };

  // Which disclosures the reader left open, per browser: ONE key holding the rule ids that are open, the way
  // the main panel remembers its settings groups. Closed is the default and an absent id is what says so — a
  // second list of closed ones would make "never touched" and "closed by hand" two different states.
  const THRESHOLDS_OPEN_KEY = "wtgui.assistantThresholdsOpen";

  function thresholdsOpen() {
    try {
      const raw = JSON.parse(localStorage.getItem(THRESHOLDS_OPEN_KEY) || "[]");
      return new Set(Array.isArray(raw) ? raw.filter((id) => typeof id === "string") : []);
    } catch {
      return new Set();
    }
  }

  function saveThresholdsOpen(open) {
    try {
      localStorage.setItem(THRESHOLDS_OPEN_KEY, JSON.stringify([...open]));
    } catch {
      /* private mode: the fold lasts for this visit */
    }
  }

  // `toggle` does not bubble, so the listener is per disclosure and re-attached with the markup it belongs to.
  function rememberThresholdOpen(details) {
    const id = details?.dataset?.asRuleThresholds;
    if (!id) return;
    const open = thresholdsOpen();
    if (details.open) open.add(id);
    else open.delete(id);
    saveThresholdsOpen(open);
  }

  // "1 threshold · silent for 240 s": the count and the value in force, both in plain text, so a closed
  // disclosure still says what its rule fires on without being opened.
  function thresholdSummary(list, s) {
    const values = list.map((t) => `${t.before} ${s[t.key]}${t.after ? ` ${t.after}` : ""}`).join(" · ");
    return `${list.length} threshold${list.length === 1 ? "" : "s"} · ${values}`;
  }

  // Aggressive mode holds keys on BOTH sides of the split — the pass clock and the wake budget as well as the
  // rules — so each pane answers for the keys it draws: disabled, marked, and explained in the control's title.
  // The switch-off button lives on the watchdog pane only; two buttons under one id would be a second control
  // for one action, and the assistant pane already names where it is.
  function heldSets(a) {
    const agg = a.aggressive || {};
    return {
      agg,
      knobs: new Set(agg.on ? (agg.holds && agg.holds.settings) || [] : []),
      rules: new Set(agg.on ? (agg.holds && agg.holds.rules) || [] : []),
    };
  }

  function heldBanner(agg, owned, { button = false } = {}) {
    if (!agg.on) return "";
    const held = ((agg.holds && agg.holds.settings) || []).filter((k) => owned.has(k));
    if (!held.length && !button) return "";
    const savedLine = agg.restore
      ? `${agg.restore.present} of your own value${agg.restore.present === 1 ? "" : "s"} come back when it is switched off; ${agg.restore.absent} key${agg.restore.absent === 1 ? "" : "s"} that were absent will be deleted again so they follow their default.`
      : "";
    return `<div class="as-group as-held">
        <h4>⚡ Aggressive mode is holding these</h4>
        <div class="as-help">The settings and rules marked <b>held</b> ${button ? "below" : "in this tab"} are set to the aggressive profile and cannot be changed${
          button
            ? ` from this tab. Switch aggressive mode off with the button below (Alt+Shift+A works too) and they are put back exactly as you had them${savedLine ? ` — ${esc(savedLine)}` : ""}`
            : `. Switch it off with the <b>⚡ Aggressive</b> switch at the top of this tab (Alt+Shift+A) and they are put back exactly as you had them${savedLine ? ` — ${esc(savedLine)}` : ""}`
        }</div>
        ${button ? `<div class="as-line"><button type="button" id="btn-as-aggressive-off" title="switch aggressive mode off and put your own settings back">Switch aggressive mode off</button></div>` : ""}
      </div>`;
  }

  // THE WATCHDOG: the panel's one sentry.
  //
  // One value for the whole panel, which is why it is a tab of the float rather than a sub-tab of an assistant:
  // one pass over the board, one journal, one escalation table. A copy under each assistant would be several
  // controls for one value — the defect the per-assistant split exists to remove. What it draws is exactly the
  // keys lib/assistant/config.js marks `watchdog`; an assistant's own settings are in that assistant's Settings.
  function renderWatchdog(force = false) {
    const host = as$("as-watchdog");
    if (!host || !assistantStateHome().assistant) return;
    if (!force && typingInside("#as-watchdog")) return;
    const a = assistantStateHome().assistant;
    const s = a.settings;
    const defs = a.ruleDefs || {};
    const levels = a.escalations || ["log", "alert", "wake", "act"];
    const health = a.health || {};
    const hs = sentryState(health);
    const lastPass = health.lastTickAt ? `${Math.max(0, Math.round((Date.now() - health.lastTickAt) / 1000))}s ago` : "not yet";
    const { agg, knobs, rules: heldRules } = heldSets(a);
    const dis = (key) => (knobs.has(key) ? ' disabled title="aggressive mode holds this setting — switch it off with the ⚡ Aggressive switch in its Settings tab to change it"' : "");
    const disRule = (id) => (heldRules.has(id) ? ' disabled title="aggressive mode holds this rule — switch it off with the ⚡ Aggressive switch in its Settings tab to change it"' : "");
    // Read once per paint: a repaint recreates every disclosure, so the remembered ones are reopened from here
    // rather than from a class left behind on an element that no longer exists.
    const openThresholds = thresholdsOpen();
    const owned = new Set(Object.keys(a.settingScope || {}).filter((k) => ownsWatchdog(k)));
    host.innerHTML = `
      ${heldBanner(agg, owned, { button: true })}
      <div class="as-group">
        <h4>The watchdog</h4>
        <div class="as-help">This panel runs ONE watchdog: one pass over the board, one journal and one escalation
        table, whichever assistants exist. Everything in this tab is the panel's, so it is set once. What belongs to
        one assistant — its model, its autonomy, its spawn mode, its wake budget and quiet windows — is in that
        assistant's <b>Settings</b> tab; its role prompt is in its <b>Role</b> tab and the trees it owns are in its
        <b>Worktrees</b> tab.</div>
        <div class="as-line">
          <label${knobs.has("enabled") ? ' class="as-held-label"' : ""}>watching <input type="checkbox" data-as-set="enabled"${s.enabled ? " checked" : ""}${dis("enabled")}></label>
          <label${knobs.has("commandAudit") ? ' class="as-held-label"' : ""} title="every command line an assistant turn writes is counted against what the panel did with it: the eight kinds, one ledger per turn. report raises a red card naming the turn, the kind and how many lines were read and never carried out, and writes that to the journal the digest reads. enforce does the same and then carries those lines out once on the next pass — never a line that already ran. A near-miss line (a known prefix that misses its shape) is journalled as unparsed instead of vanishing.">command audit <select data-as-set="commandAudit"${dis("commandAudit")}>${(a.commandAuditModes || ["off", "report", "enforce"]).map((v) => `<option value="${v}"${s.commandAudit === v ? " selected" : ""}>${v === "off" ? "off — nothing is checked" : v === "report" ? "report — red card and journal" : "enforce — also replay once"}</option>`).join("")}</select></label>
        </div>
        <div class="as-line"><label${knobs.has("spawnAutoStart") ? ' class="as-held-label"' : ""} title="a spawn card with no run behind it is always named after about two minutes. With this on, the panel starts that card once by itself instead of only telling you — it never retries a card it has already tried, and a card you discarded is never started">auto-start a stuck card <input type="checkbox" data-as-set="spawnAutoStart"${s.spawnAutoStart ? " checked" : ""}${dis("spawnAutoStart")}></label><span class="as-hint">one attempt, never a retry — off by default</span></div>
        <div class="as-help"><b>watching</b> is the alert switch: while it is off no rule is evaluated at all, so nothing is noticed and nothing is journalled. <b>command audit</b> is the journal's other half: off reads nothing, report raises a red card and a journal line, enforce also carries out the lines nothing accounted for. With auto-start on, a card nobody clicked is started once by the panel rather than only being named.</div>
        <div class="as-help">sentry: ${hs ? `<b>${esc(hs)}</b> — the server watchdog restarts the clock and runs a missed pass` : "clock running"} · last pass ${esc(lastPass)} · every ${esc(String(health.everySeconds || s.seconds))}s${health.resumed ? " · resumed after a restart" : ""}</div>
      </div>
      <div class="as-group">
        <h4>Every pass</h4>
        <div class="as-line"><label${knobs.has("seconds") ? ' class="as-held-label"' : ""} title="how often the sentry looks at the board">pass every <input type="number" min="2" max="120" data-as-set="seconds" value="${s.seconds}"${dis("seconds")}> s</label></div>
        <div class="as-help">One pass is one look at every card, approval and watch. The bar each rule fires on sits
        under the rule itself below, except the two quiet windows, which are an assistant's rather than the pass's.</div>
      </div>
      <div class="as-group">
        <h4>Per-rule escalation</h4>
        ${Object.entries(defs)
          .map(([id, def]) => {
            const all = RULE_THRESHOLDS[id] || [];
            // Only the bars the PASS owns are drawn here; the two quiet windows are the assistant's own numbers,
            // and drawing them here as well is the duplicate this split removes.
            const thresholds = all.filter((t) => ownsWatchdog(t.key));
            const elsewhere = all.filter((t) => !ownsWatchdog(t.key));
            // The disclosure sits directly under the row it feeds, closed unless the reader left it open. Its
            // summary names the value in force, so a rule row and its bar read as one thing even folded.
            const disclosure = thresholds.length
              ? `<details class="as-rule-thresholds" data-as-rule-thresholds="${esc(id)}"${openThresholds.has(id) ? " open" : ""}>
              <summary title="the bar this rule fires on — open to change it">${esc(thresholdSummary(thresholds, s))}</summary>
              <div class="as-line">${thresholds
                .map(
                  (t) => `<label${t.title ? ` title="${esc(t.title)}"` : ""}>${esc(t.before)} <input type="number" min="${t.min}" max="${t.max}" data-as-set="${t.key}" value="${s[t.key]}"${dis(t.key)}>${t.after ? ` ${esc(t.after)}` : ""}</label>`,
                )
                .join("")}</div>
              ${id === "loop" ? `<div class="as-help">Raise this if “same call” is noisy on your agents — an identical error repeating is judged on the same bar.</div>` : ""}
            </details>`
              : "";
            const movedHelp = elsewhere.length
              ? `<div class="as-help">Its bar — ${esc(elsewhere.map((t) => `${t.before} ${s[t.key]}${t.after ? ` ${t.after}` : ""}`).join(" · "))} — is a quiet window of an assistant's, set in that assistant's <b>Settings</b> tab.</div>`
              : "";
            return `<div class="as-rule-row">
              <span class="as-rule-name"><b>${esc(def.label)}</b><i>${esc(def.hint)}</i></span>
              <select data-as-rule="${esc(id)}"${disRule(id)}>${levels.map((v) => `<option value="${v}"${s.rules[id] === v ? " selected" : ""}>${v}</option>`).join("")}</select>
            </div>${disclosure}${movedHelp}`;
          })
          .join("")}
        <div class="as-help">log keeps it in the journal · alert shows it under Alerts · wake asks the assistant about it (rate limited) · act wakes it and lets it send a reply when autonomy allows.</div>
        <div class="as-help">Leftover work and a silent child are judged from what the board and the gateway already know — no extra git or sqlite pass.</div>
      </div>
      <div class="as-group">
        <h4>Now</h4>
        <div class="as-line">
          <button type="button" id="btn-as-check" title="one sentry pass, no waiting for the clock">Check the board now</button>
          <button type="button" id="btn-as-wake" title="ask the assistant what it sees — one turn">Ask what it sees</button>
          <span class="as-err" id="as-watchdog-err"></span>
        </div>
        <div class="as-help">${a.sweeps.lastHour}/${a.sweeps.limit} sweep wakes in the last hour — events are never budgeted${a.wakePending ? ` · ${a.wakePending} queued behind the running turn` : ""} · model at ${esc(a.settings.model || "(gateway default model)")}</div>
      </div>`;
    // Each threshold disclosure remembers itself. `toggle` does not bubble, and this repaint replaces the
    // elements rather than mutating them, so the listener goes on the new element every time.
    for (const d of host.querySelectorAll?.("details.as-rule-thresholds") || []) {
      d.addEventListener("toggle", () => rememberThresholdOpen(d));
    }
  }

  // ---- the links tab: one board-wide registry ------------------------------------------------------
  //
  // The Links tab is the PANEL's, like the Bridge: ONE registry for the whole board, one row per normalised url, and
  // each row carries the initiatives it belongs to. The Initiatives tab's own Links sections still draw one
  // initiative's subset in its own order, but they read that subset from the same store (lib/initiatives.js `linksFor`
  // delegates to lib/links.js), so the two surfaces cannot drift.
  //
  // NOTHING HERE DELETES A LINK BECAUSE AN INITIATIVE WENT AWAY. Put away is soft (`archivedAt`), a row may carry no
  // chip at all (a board-wide reference not filed yet), and a membership whose initiative is gone is dropped by the
  // VIEW, never by the store. A chip's first press filters this tab; a second press, on a tab already filtered to that
  // chip, opens that initiative's own pane (public/core/links-tab.js `chipPress`). The search box is one rule with a
  // test too (public/core/link-search.js): a space means AND, every term is a case-insensitive substring of the
  // name, the description or the url, and a quoted phrase keeps its space.
  const LINK_READ_GAP_MS = 6000;
  const LINK_URL_CLIP = 88;
  let linkDoc = null;
  let linkErr = "";
  let linkReadAt = 0;
  let linkTried = false;
  let linkLoading = false;
  // The tab's own narrowing and open books. They live in module state because the float is rebuilt on every snapshot:
  // a filter set a moment ago, a draft half typed, or the form the reader opened must survive the repaint that follows.
  let linkSearch = "";
  let linkFilter = "";
  let linkAway = false;
  let linkAddOpen = false;
  let linkEditId = "";
  let linkArm = "";
  let linkStatus = null; // { text, bad }
  // THE TAB'S TAG NARROWING (queue row 1580). Independent of the search box and of the initiative filter, and composed
  // with both: a tag press narrows the rows the search already matched, and clearing one leaves the other applied. The
  // state is the page's own (the Links tab has no URL record), which is why it lives here beside the search text.
  let linkTagSel = null; // null = every tag pressed
  let linkTagMode = "any"; // "any" | "all"
  let linkTagOpen = false; // the New tag form
  let linkTagDraft = { ident: "", name: "", color: "" };
  let linkTagBusy = false;
  const linkNewDraft = { name: "", url: "", description: "", kind: "", initiatives: new Set(), tagIds: new Set() };
  const linkEditDrafts = new Map(); // link id -> { name, url, description, kind, initiatives: Set, tagIds: Set }
  const linkSearchApi = () => globalThis.wtLinkSearch || null;
  const linkRuleApi = () => globalThis.wtLinksTab || null;
  // THE TAB'S ORDER (lib/link-view-order.js, public/core/links-tab.js). The mode is the PANEL's, read from the
  // snapshot's `settings.linksSort` on every paint, so a save made anywhere is what the next frame draws and a reload
  // needs no page-local memory. A snapshot that predates the key reads as `edited`, the registry's own order.
  const linkSortMode = () => {
    const api = linkRuleApi();
    return api && typeof api.sortModeOf === "function" ? api.sortModeOf(assistantStateHome().settings?.linksSort) : "edited";
  };
  const linkSortRows = (rows) => {
    const api = linkRuleApi();
    return api && typeof api.sortLinks === "function" ? api.sortLinks(rows, linkSortMode()) : rows;
  };
  const linkKnown = () => (Array.isArray(linkDoc?.initiatives) ? linkDoc.initiatives : []);
  // THE BOARD'S ONE TAG REGISTRY rides the same read (`linkDoc.tags`), so the chips, the filter and the New tag form
  // draw from the document the Initiatives tab draws from. A tag created here is that tag; nothing is copied onto a
  // link but a registry id.
  const linkTagDoc = () => (linkDoc?.tags && typeof linkDoc.tags === "object" ? linkDoc.tags : null);
  const linkTagRegistry = () => (Array.isArray(linkTagDoc()?.tags) ? linkTagDoc().tags : []);
  const linkTagById = (id) => linkTagRegistry().find((tag) => String(tag.id) === String(id)) || null;
  const linkTagCaps = () => (linkTagDoc()?.caps && typeof linkTagDoc().caps === "object" ? linkTagDoc().caps : {});
  const linkTagPalette = () => (Array.isArray(linkTagDoc()?.palette) ? linkTagDoc().palette : []);
  const linkTagName = (tag) => String(tag?.name || tag?.ident || "");
  // A row's OWN tags and the ones it INHERITS are two lists on the wire and stay two here: the inherited chip says
  // which initiative it came from, and the own chip is the one Amend can remove.
  const linkTagsOf = (link) => ({
    own: Array.isArray(link?.tags) ? link.tags : [],
    inherited: Array.isArray(link?.inheritedTags) ? link.inheritedTags : [],
  });
  // What the tag FILTER reads: both kinds, because "show me the SSO work" must find the link filed under an SSO card
  // exactly as it finds one the reader tagged by hand.
  const linkTagIds = (link) => {
    const { own, inherited } = linkTagsOf(link);
    return [...new Set([...own, ...inherited].map((tag) => String(tag?.id ?? "")).filter(Boolean))];
  };
  const linkInitiative = (id) => linkKnown().find((init) => String(init.id) === String(id)) || null;
  const linkKindsNow = () => (Array.isArray(linkDoc?.linkKinds) && linkDoc.linkKinds.length ? linkDoc.linkKinds : LINK_KIND_FALLBACK);
  const linkCaps = () => linkDoc?.caps || {};
  const linkUrlLabel = (url) => {
    const text = String(url == null ? "" : url);
    return text.length > LINK_URL_CLIP ? `${text.slice(0, LINK_URL_CLIP - 1)}…` : text;
  };
  const linkWhen = (link) => {
    const iso = link?.updatedAt || link?.createdAt;
    const at = Date.parse(String(iso || ""));
    if (!Number.isFinite(at)) return "";
    return `${link?.archivedAt ? "put away" : "edited"} ${relTime(iso)} ago`;
  };
  const linkFind = (id) => [...(Array.isArray(linkDoc?.links) ? linkDoc.links : []), ...(Array.isArray(linkDoc?.archived) ? linkDoc.archived : [])].find((l) => String(l.id) === String(id)) || null;

  async function loadLinks({ force = false } = {}) {
    if (linkLoading) return;
    if (!force && linkTried && Date.now() - linkReadAt < LINK_READ_GAP_MS) return;
    linkLoading = true;
    linkTried = true;
    try {
      const r = await apiFetch("/api/links", {}, { timeoutMs: 12000 });
      const d = await r.json().catch(() => ({}));
      // A 409 is the store saying it cannot be read: that is an ANSWER, and the pane draws its sentence rather than
      // "no answer". Every other non-2xx is an error the reader can retry.
      if (!r.ok && !Array.isArray(d.links)) throw new Error(d.error || `HTTP ${r.status}`);
      linkDoc = d;
      linkErr = r.ok ? "" : String(d.error || `HTTP ${r.status}`);
    } catch (err) {
      linkErr = String((err && err.message) || err);
    } finally {
      linkLoading = false;
      linkReadAt = Date.now();
      // A READ THE READER ASKED FOR IS PAINTED EVEN WITH THE CARET IN THE SEARCH BOX: Refresh is a press, not a poll,
      // and a read that lands without drawing looks like a dead button. A poll stays guarded (see renderLinks).
      if (assistantStateHome().assistantView?.assistant === "links") renderLinks(Boolean(force));
    }
  }
  // A write answers the whole document the next GET would, so the pane adopts it rather than re-reading.
  function adoptLinks(d) {
    if (!d || !Array.isArray(d.links)) return;
    linkDoc = d;
    linkErr = "";
    linkTried = true;
    linkReadAt = Date.now();
  }
  function linkSource() {
    return linkAway ? (Array.isArray(linkDoc?.archived) ? linkDoc.archived : []) : (Array.isArray(linkDoc?.links) ? linkDoc.links : []);
  }
  // WHAT THE TAG FILTER HAS PRESSED, as ids. `null` is every tag pressed; a stale id (a tag deleted in another tab,
  // or a read from before the registry changed) is DROPPED rather than narrowing the list to nothing.
  function linkTagSelected() {
    const all = linkTagRegistry().map((tag) => tag.id);
    if (linkTagSel === null) return all;
    return all.filter((id) => linkTagSel.has(id));
  }
  // IS ANYTHING BEING NARROWED BY TAG? The rest state is every tag pressed matching any, which is no filter at all.
  function linkTagFilterActive() {
    const all = linkTagRegistry();
    const sel = linkTagSelected();
    if (!sel.length) return false;
    if (linkTagMode === "all") return true;
    return sel.length !== all.length;
  }
  // THE THREE NARROWINGS COMPOSE: the initiative chip, then the tag filter, then the search box. Each is applied to
  // what the one before it left, so a reader can type a word, press a tag and press an initiative chip and get the
  // rows that match ALL of them - never one control replacing another.
  function linkShown() {
    const source = linkSource();
    const byChip = linkFilter ? source.filter((l) => (Array.isArray(l.initiatives) ? l.initiatives : []).some((m) => String(m.id) === String(linkFilter))) : source;
    const tagApi = globalThis.wtInitiativeFold;
    const filtering = linkTagFilterActive();
    const byTag = filtering && tagApi && typeof tagApi.tagFilterMatch === "function" ? byChip.filter((l) => tagApi.tagFilterMatch(linkTagIds(l), linkTagSelected(), linkTagMode)) : byChip;
    const api = linkSearchApi();
    return api ? api.filterLinks(byTag, linkSearch) : byTag;
  }
  function linkCountText() {
    const api = linkRuleApi();
    const source = linkSource();
    const shown = linkShown();
    const narrowed = Boolean(String(linkSearch || "").trim() || linkFilter || linkTagFilterActive());
    return api ? api.countLine({ shown: shown.length, total: source.length, narrowed }) : `${shown.length} of ${source.length}`;
  }
  function linkFilterTitle() {
    const api = linkRuleApi();
    return api ? api.filterTitle(linkKnown(), linkFilter) : "";
  }
  // THE ORDER CONTROL (row 1610): two states, one press each, drawn from the module's own rows so the ids and the
  // words have one home. A real pressed state (aria-pressed) rather than colour alone, and the tooltip carries the
  // rule. It sorts the rows the three narrowings LEFT, so it is an order and never a fourth filter.
  function linkSortControlHtml() {
    const api = linkRuleApi();
    const rows = api && Array.isArray(api.SORT_INFO)
      ? api.SORT_INFO
      : [
          { id: "edited", label: "edited", hint: "newest change first" },
          { id: "created", label: "created", hint: "newest filed first" },
        ];
    const mode = linkSortMode();
    return `<span class="links-sortseg" role="group" aria-label="the order the links are drawn in - edited is newest change first, created is newest filed first">${rows
      .map(
        (row) =>
          `<button type="button" class="links-sortbtn" data-links-sort="${esc(row.id)}" aria-pressed="${mode === row.id ? "true" : "false"}" title="${esc(`draw the rows ${row.hint || row.label} - the choice is the panel's, saved in config.json and read back on a reload`)}">${esc(row.label)}</button>`,
      )
      .join("")}</span>`;
  }
  function linkKindChipsHtml(key, chosen, disabled) {
    return linkKindsNow()
      .map(
        (kind) =>
          `<label class="init-link-kind ${linkKindClass(kind)}" title="${esc(`file this as ${linkKindLabel(kind).toLowerCase()}`)}"><input type="radio" name="links-kind-${esc(key)}" value="${esc(kind)}" data-links-kind${chosen === kind ? " checked" : ""}${disabled ? " disabled" : ""}><span class="chip">${esc(linkKindLabel(kind))}</span></label>`,
      )
      .join("");
  }
  // The initiatives a row is filed under, as toggles. A checkbox each, so Space and a screen reader both work; the
  // chip is the input's label. NOTHING PRESSED IS A REAL ANSWER: the row then draws a "no initiative" chip.
  function linkPicksHtml(chosen) {
    const all = linkKnown();
    if (!all.length) return `<span class="as-hint">no initiative exists yet - this link is filed with none, and its row says so</span>`;
    return `<div class="links-picks" role="group" aria-label="initiatives this link belongs to">${all
      .map((init) => {
        const on = chosen instanceof Set ? chosen.has(String(init.id)) : false;
        return `<label class="chip links-pick${on ? " is-on" : ""}" title="${esc(`${init.title}${init.archivedAt ? " (put away)" : ""}`)}"><input type="checkbox" data-links-pick="${esc(init.id)}"${on ? " checked" : ""}><span>${esc(oneLine(init.title, 42))}</span></label>`;
      })
      .join("")}</div>`;
  }
  // THE LINK'S OWN TAGS, AS TOGGLES. A checkbox each, so Space and a screen reader both work. NOTHING PRESSED IS A
  // REAL ANSWER: the row then simply carries no tags of its own, and the inherited ones (if any) still draw.
  function linkTagPicksHtml(chosen) {
    const all = linkTagRegistry();
    if (!all.length) return `<span class="as-hint">no tag exists yet - New tag above adds the first one, and a link may carry it with no initiative at all</span>`;
    return `<div class="links-picks links-tagpicks" role="group" aria-label="this link's own tags - the ones it carries itself, beside any it inherits">${all
      .map((tag) => {
        const on = chosen instanceof Set ? chosen.has(String(tag.id)) : false;
        const desc = String(tag.description || "").trim();
        return `<label class="chip links-pick links-tagpick init-tag-${esc(String(tag.color || "slate"))}${on ? " is-on" : ""}" title="${esc(`own tag ${tag.ident} - ${linkTagName(tag)}${desc ? ` (${desc})` : ""}`)}"><input type="checkbox" data-links-tagpick="${esc(tag.id)}"${on ? " checked" : ""}><span>${esc(tag.ident)}</span></label>`;
      })
      .join("")}</div>`;
  }
  // THE ROW'S TAG CHIPS: its OWN first, then the ones it INHERITS from an initiative, drawn with a dashed edge and a
  // title that names the card they come from. The inherited chip is READ ONLY here on purpose - it is the initiative's
  // tag, and it moves when that card's tags move (never a copy taken when the link was filed).
  function linkTagChipsHtml(link) {
    const { own, inherited } = linkTagsOf(link);
    if (!own.length && !inherited.length) return "";
    const chips = own
      .map((tag) => {
        const desc = String(tag.description || "").trim();
        return `<span class="init-tag init-tag-${esc(String(tag.color || "slate"))} links-tag" data-links-tag="${esc(tag.id)}" title="${esc(`own tag ${tag.ident} - ${linkTagName(tag)}${desc ? ` (${desc})` : ""}; Amend changes it`)}">${esc(tag.ident)}</span>`;
      })
      .join("");
    const inheritedChips = inherited
      .map((tag) => {
        const from = (Array.isArray(tag.from) ? tag.from : []).map((one) => String(one.title || one.id || "")).filter(Boolean);
        const where = from.join(", ") || "an initiative";
        return `<span class="init-tag init-tag-${esc(String(tag.color || "slate"))} links-tag is-inherited" data-links-inherited-tag="${esc(tag.id)}" title="${esc(`inherited: ${tag.ident} - ${linkTagName(tag)}, from ${where}. It follows that initiative's tags; adding or removing it there moves this chip`)}">${esc(tag.ident)}</span>`;
      })
      .join("");
    return `<span class="links-tags" data-links-tags="${esc(link.id)}">${chips}${inheritedChips}</span>`;
  }
  function linkFormHtml(key, draft) {
    const caps = linkCaps();
    const capName = Number(caps.linkTitle) || 120;
    const capDesc = Number(caps.linkDescription) || 500;
    const capUrl = Number(caps.linkUrl) || 2048;
    const detected = draft.kind || linkKindOf(draft.url);
    return `<div class="links-form" data-links-form="${esc(key)}">
        <div class="links-form-row">
          <input type="text" class="init-notefield links-field-name" data-links-field="name" maxlength="${capName}" spellcheck="false" placeholder="name - what this points at" value="${esc(draft.name)}" aria-label="link name">
          <input type="text" class="init-notefield links-field-url" data-links-field="url" maxlength="${capUrl}" spellcheck="false" placeholder="https://..." value="${esc(draft.url)}" aria-label="link url - http(s) only">
        </div>
        <input type="text" class="init-notefield links-field-desc" data-links-field="description" maxlength="${capDesc}" spellcheck="false" placeholder="description (optional) - why this matters" value="${esc(draft.description)}" aria-label="link description (optional)">
        <div class="init-link-kinds" role="radiogroup" aria-label="link kind - required">${linkKindChipsHtml(key, detected, false)}</div>
        ${linkPicksHtml(draft.initiatives)}
        ${linkTagPicksHtml(draft.tagIds)}
        <div class="init-link-write-row">
          <button type="button" class="init-mini primary" data-links-save="${esc(key)}">${key === "new" ? "File link" : "Save link"}</button>
          <button type="button" class="init-mini" data-links-cancel="${esc(key)}">Cancel</button>
          <span class="as-hint">${capName} name / ${capDesc} description / ${capUrl} url - kind required, http(s) only, over-cap refused</span>
        </div>
      </div>`;
  }
  // THE TAG BAR (queue row 1580): the board's tags as filter toggles, the any/all switch, a Clear of the TAG filter
  // alone, and the way to mint a tag from this tab. It composes with the search box and the initiative chip rather than
  // replacing either; the count beside the box is what survived all three. Drawn whenever a registry is wired, because
  // an empty bar is where the reader learns a tag can be made here.
  function linkTagBarHtml() {
    const doc = linkTagDoc();
    if (!doc) return "";
    const tags = linkTagRegistry();
    const unreadable = doc.readable === false;
    const sel = new Set(linkTagSelected());
    const active = linkTagFilterActive();
    const toggles = tags
      .map((tag) => {
        const on = sel.has(String(tag.id));
        const desc = String(tag.description || "").trim();
        return `<button type="button" class="init-tag init-tag-${esc(String(tag.color || "slate"))}${on ? " is-on" : " is-off"}" data-links-tagtoggle="${esc(tag.id)}" aria-pressed="${on ? "true" : "false"}" title="${esc(
          `${on ? "showing" : "hiding"} the links tagged ${linkTagName(tag)}${desc ? ` (${desc})` : ""} - its own tags and the ones it inherits; every tag starts pressed`,
        )}">${esc(tag.ident)}</button>`;
      })
      .join("");
    const modeHtml = `<span class="init-seg init-tagmode" role="group" aria-label="a link must carry any of the pressed tags, or all of them">
        <button type="button" class="init-view init-tagmode-btn" data-links-tagmode="any" aria-pressed="${linkTagMode === "any" ? "true" : "false"}" title="a link is shown when it carries ANY of the pressed tags">any</button>
        <button type="button" class="init-view init-tagmode-btn" data-links-tagmode="all" aria-pressed="${linkTagMode === "all" ? "true" : "false"}" title="a link is shown only when it carries EVERY pressed tag">all</button>
      </span>`;
    const storeline = unreadable
      ? `<span class="as-hint init-tagbar-bad">the tag registry cannot be read: ${esc(doc.error || "")} - filtering is off, and nothing about tags may be written</span>`
      : tags.length
        ? ""
        : `<span class="as-hint">no tags yet - New tag adds the first one, and a link may carry it with no initiative</span>`;
    return `<div class="init-tagbar links-tagbar" data-links-tagbar>
        <span class="init-tagbar-label" title="the board's tags - one registry for both tabs; a link carries an id, so renaming a tag follows every row">Tags</span>
        <div class="init-tagtoggles links-tagtoggles" role="group" aria-label="filter the links by tag - every tag starts pressed; a press narrows the rows the search already matched">
          ${toggles}
          ${storeline}
        </div>
        ${tags.length ? modeHtml : ""}
        <button type="button" class="init-mini init-tag-clear links-tag-clear" data-links-tagclear${active ? "" : " disabled"} title="${active ? "press every tag back on and match any of them - the search and the initiative chip stay as they are" : "every tag is already pressed and matching any - there is nothing to clear"}">Clear tags</button>
        <button type="button" class="init-mini init-tag-manage links-tag-new" data-links-tagnew aria-expanded="${linkTagOpen ? "true" : "false"}"${unreadable ? " disabled" : ""} title="create a tag in the board's one registry - it appears on the Initiatives tab too">New tag</button>
      </div>
      ${linkTagOpen ? linkTagCreateHtml() : ""}`;
  }
  // ONE ROW for the create: ident, name and a palette colour, the same caps the Initiatives tab's manager prints. A
  // missing field is refused by the registry with its own sentence, which lands on the tab's status line.
  function linkTagCreateHtml() {
    const caps = linkTagCaps();
    const palette = linkTagPalette().length ? linkTagPalette() : [{ id: "slate", label: "slate" }];
    const identMin = Number(caps.identMin) || 2;
    const identMax = Number(caps.identMax) || 6;
    const nameMax = Number(caps.name) || 40;
    const color = String(linkTagDraft.color || palette[0].id);
    const options = palette.map((one) => `<option value="${esc(one.id)}"${one.id === color ? " selected" : ""}>${esc(one.label || one.id)}</option>`).join("");
    return `<div class="links-tagform" data-links-tagform>
        <input type="text" class="init-notefield links-tagfield-ident" data-links-tagfield="ident" maxlength="${identMax}" spellcheck="false" placeholder="ident" value="${esc(linkTagDraft.ident)}" aria-label="tag ident - ${identMin} to ${identMax} letters or digits">
        <input type="text" class="init-notefield links-tagfield-name" data-links-tagfield="name" maxlength="${nameMax}" spellcheck="false" placeholder="name - the full word the ident stands for" value="${esc(linkTagDraft.name)}" aria-label="tag name">
        <select class="links-tagfield-color" data-links-tagfield="color" aria-label="tag colour">${options}</select>
        <button type="button" class="init-mini primary" data-links-tagsave="${linkTagBusy ? "busy" : "new"}">Create tag</button>
        <button type="button" class="init-mini" data-links-tagcancel>Cancel</button>
        <span class="as-hint">${identMin}-${identMax} letters or digits, a name, one palette colour - the same registry the Initiatives tab reads</span>
      </div>`;
  }
  function linkChipHtml(link, member) {
    const init = linkInitiative(member.id);
    const title = init ? init.title : String(member.id);
    const on = String(linkFilter) === String(member.id);
    const next = on ? "opens this initiative's pane" : "filters the tab to this initiative";
    return `<button type="button" class="chip links-initchip${on ? " is-on" : ""}${init?.archivedAt ? " is-away" : ""}" data-links-chip="${esc(member.id)}" aria-pressed="${on ? "true" : "false"}" title="${esc(`${title} - ${next}`)}">${esc(oneLine(title, 42))}</button>`;
  }
  // THE BOARD'S OWN M BADGE. The tag is not re-derived here: `ownerTagOf` is the chart's rule ("Manager 2" -> "M2"),
  // read from the board's own export the page already carries, so a links row and the worktree column cannot spell one
  // assistant two ways. A page without the board (a test harness) draws the owner's name rather than a made-up tag.
  function linkOwnerTag(owner) {
    const api = window.WMApp && window.WMApp.merge;
    if (api && typeof api.ownerTagOf === "function") return String(api.ownerTagOf({ assistant: { name: owner?.name || "", label: owner?.label || "" } }) || "");
    return String(owner?.name || "");
  }
  // THE ROW'S TASK FACT: the id the link names, the assistant that owns it BY NAME (read from its queue at read time,
  // never a copy on the link), whether that owner was derived from the row's own text, and the M badge whose press
  // opens that assistant's chat with the reader's question already started. A link with no stored key draws nothing
  // here; a key whose assistant has left the board keeps the id and claims nobody.
  function linkTaskHtml(link) {
    const api = globalThis.wtLinkOwner;
    const task = link && link.task;
    const id = api && typeof api.taskId === "function" ? api.taskId(task) : "";
    if (!task || !id) return "";
    const owner = link && link.owner ? link.owner : null;
    const words = api && typeof api.ownerLine === "function" ? api.ownerLine(owner, task) : { kind: "unknown", text: "" };
    const derived = api && typeof api.derivedLine === "function" ? api.derivedLine(task) : "";
    const ownerName = String(owner?.name || "").trim();
    const tag = owner ? linkOwnerTag(owner) : "";
    const badgeTitle = api && typeof api.badgeWords === "function" ? api.badgeWords({ ...owner, tag }, task) : "";
    const badge = tag
      ? `<button type="button" class="owner-tag links-owner" data-links-owner="${esc(owner?.assistantId || "")}" data-links-task="${esc(id)}" data-links-name="${esc(link.name || "")}" data-links-url="${esc(link.url || "")}" aria-label="${esc(badgeTitle)}" title="${esc(badgeTitle)}">${esc(tag)}</button>`
      : "";
    const who = ownerName || "an assistant";
    const inQueue = Boolean(ownerName) && owner?.found !== false;
    return `<div class="links-taskline" data-links-taskline="${esc(id)}" data-links-taskstate="${esc(words.kind)}">
          <span class="links-task mono" title="${esc(`task #${id}${inQueue ? ` in ${who}'s queue` : ""}`)}">#${esc(id)}</span>
          ${words.text ? `<span class="links-taskowner${words.kind === "gone" ? " is-gone" : ""}">${esc(words.text)}</span>` : ""}
          ${derived ? `<span class="as-hint links-taskderived" title="the owner was parsed from this row's own text, not recorded when the link was filed">${esc(derived)}</span>` : ""}
          ${badge}
        </div>`;
  }
  function linkRowHtml(link) {
    if (String(linkEditId) === String(link.id)) {
      const draft = linkEditDrafts.get(String(link.id)) || { name: link.name, url: link.url, description: link.description || "", kind: link.kind, initiatives: new Set() };
      return `<article class="links-row is-editing" data-links-row="${esc(link.id)}">${linkFormHtml(link.id, draft)}</article>`;
    }
    const members = Array.isArray(link.initiatives) ? link.initiatives : [];
    const chips = members.length
      ? members.map((m) => linkChipHtml(link, m)).join("")
      : `<span class="chip links-noinit" title="no initiative holds this link - it is a board-wide reference, and filing it again is one press in Amend">no initiative</span>`;
    const armed = String(linkArm) === String(link.id);
    const actions = linkAway
      ? `<button type="button" class="init-mini" data-links-restore="${esc(link.id)}" title="bring it back exactly where it was - memberships, order and wording are untouched">Restore</button>`
      : `<button type="button" class="init-mini" data-links-edit="${esc(link.id)}" title="change the name, the description, the url, the kind or the initiatives - the row keeps its place">Amend</button>
         <button type="button" class="init-mini${armed ? " is-armed" : ""}" data-links-away="${esc(link.id)}" title="${armed ? "press again and it leaves the list - Restore brings it back" : "put it away - the first press asks, the second does it; nothing is deleted"}">${armed ? "Put away?" : "Put away"}</button>`;
    return `<article class="links-row${link.archivedAt ? " is-away" : ""}" data-links-row="${esc(link.id)}">
        <div class="links-row-head">
          <span class="chip links-kind ${linkKindClass(link.kind)}" style="${esc(linkKindStyle(link.kind))}" title="${esc(`${linkKindLabel(link.kind)} - the kind this reference is filed as`)}">${esc(linkKindLabel(link.kind))}</span>
          <a class="links-name" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer" title="${esc(`${link.url} - opens in a new tab`)}">${esc(link.name)}</a>
          ${linkWhen(link) ? `<span class="links-when as-hint" title="${esc(String(link.updatedAt || link.createdAt || ""))}">${esc(linkWhen(link))}</span>` : ""}
        </div>
        ${link.description ? `<p class="links-desc">${esc(link.description)}</p>` : ""}
        <div class="links-row-foot">
          <button type="button" class="links-url mono" data-links-copy="${esc(link.id)}" title="${esc(`copy ${link.url}`)}">${esc(linkUrlLabel(link.url))}</button>
        </div>
        ${linkTaskHtml(link)}
        <div class="links-row-meta">
          <span class="links-chips">${chips}</span>
          ${linkTagChipsHtml(link)}
          <span class="links-row-actions">${actions}</span>
        </div>
      </article>`;
  }
  function linkRowsHtml() {
    const shown = linkSortRows(linkShown());
    const total = linkSource().length;
    if (shown.length) return shown.map(linkRowHtml).join("");
    const api = linkSearchApi();
    const sentence = api ? api.emptySentence({ query: linkSearch, filterTitle: linkFilterTitle(), total }) : "";
    if (total) {
      return `<div class="as-empty links-empty" data-links-empty>
          <h5>${esc(sentence || "nothing matches")}</h5>
          <p class="as-help">${linkFilter || linkTagFilterActive() ? "The tab is narrowed by an initiative chip and by its tags, and the search box may be narrowed too. Clear all three to see every active row." : "Nothing is hidden: the search is a contains over the name, the description, the url and every tag's ident and name, and * matches any run of characters."}</p>
          <div class="as-actions"><button type="button" data-links-clearall>Clear the search, the tags and the initiative filter</button></div>
        </div>`;
    }
    return `<div class="as-empty links-empty" data-links-empty>
        <h5>${linkAway ? "nothing is put away" : "nothing filed yet"}</h5>
        <p class="as-help">${
          linkAway
            ? "Put away is soft: a row you put away waits here, with its initiatives and its place, until you restore it."
            : "A link is one reference the board keeps - a ticket, a document, a pull request. One row per url, and the initiatives it belongs to are chips on that row."
        }</p>
        ${linkAway ? "" : `<div class="as-actions"><button type="button" class="primary" data-links-add>File the first link</button></div>`}
      </div>`;
  }
  function paintLinkRows() {
    const host = as$("as-links");
    if (!host) return;
    const body = host.querySelector("[data-links-rows]");
    if (body) body.innerHTML = linkRowsHtml();
    const count = host.querySelector("[data-links-count]");
    if (count) count.textContent = linkCountText();
  }
  function renderLinks(force = false) {
    const host = as$("as-links");
    if (!host) return;
    // A poll must never take the reader's caret out of the search box or a form. The reader's own press is forced.
    if (!force && typingInside("#as-links")) return;
    if (!linkTried) {
      host.innerHTML = `<div class="as-empty">reading the links…</div>`;
      void loadLinks();
      return;
    }
    if (!linkDoc) {
      host.innerHTML = `<div class="as-empty">could not read the links: ${esc(linkErr || "no answer")} <button type="button" data-links-refresh>Try again</button></div>`;
      return;
    }
    if (!linkLoading && Date.now() - linkReadAt > LINK_READ_GAP_MS) void loadLinks();
    const unreadable = linkDoc.readable === false;
    const awayCount = Array.isArray(linkDoc.archived) ? linkDoc.archived.length : 0;
    const filterTitle = linkFilterTitle();
    const storeLine = unreadable
      ? `<div class="as-ask is-bad" role="alert"><b>The links store cannot be read, so nothing may be written.</b> ${esc(linkDoc.error || "")} The file is left exactly as it is: fix or move it, then try again.</div>`
      : linkDoc.found === false
        ? `<p class="as-help">nothing filed yet - the first link creates <span class="mono">${esc(String(linkDoc.file || "links.json").split(/[\\/]/).pop())}</span> beside the panel's other state</p>`
        : `<p class="as-help">${Number(linkDoc.counts?.links) || 0} active link${(Number(linkDoc.counts?.links) || 0) === 1 ? "" : "s"}${awayCount ? `, ${awayCount} put away` : ""}${linkDoc.migratedFrom ? ` - folded from ${Number(linkDoc.migratedFrom.initiatives) || 0} initiative${Number(linkDoc.migratedFrom.initiatives) === 1 ? "" : "s"}` : ""} in <span class="mono" title="${esc(linkDoc.file || "")}">${esc(String(linkDoc.file || "links.json").split(/[\\/]/).pop())}</span></p>`;
    const toolbar = `<div class="links-toolbar">
        <h4>Links <span class="as-hint">the references the board keeps - one row per url, and the initiatives each one belongs to</span></h4>
        <div class="as-actions links-actions">
          <button type="button" data-links-add aria-expanded="${linkAddOpen ? "true" : "false"}"${unreadable ? " disabled" : ""} title="${linkAddOpen ? "close the form - a saved link closes it too" : "file a link - no initiative is a real answer"}">${linkAddOpen ? "Close" : "New link"}</button>
          <button type="button" data-links-away-toggle aria-pressed="${linkAway ? "true" : "false"}" title="show the rows that are put away - Restore brings one back exactly where it was">${linkAway ? "Active" : `Put away${awayCount ? ` (${awayCount})` : ""}`}</button>
          <button type="button" data-links-refresh title="read the registry again">Refresh</button>
        </div>
      </div>`;
    const searchRow = `<div class="links-searchrow">
        <input type="search" class="links-search" data-links-search value="${esc(linkSearch)}" spellcheck="false" placeholder="search name, description, url or tag" aria-label="search the links - every word has to be there, and double quotes keep a phrase together" title="a case-insensitive search over each row's name, description, url and every tag's ident and name (its own tags and the ones it inherits): a space means every word has to be there, and double quotes keep a phrase together">
        <button type="button" class="links-clearx" data-links-clearfilter title="clear the initiative filter" aria-label="clear the initiative filter"${linkFilter ? "" : " disabled"}>✕</button>
        ${linkSortControlHtml()}
        <span class="links-count" data-links-count>${esc(linkCountText())}</span>
      </div>`;
    const filterLine = linkFilter
      ? `<div class="links-filterline"><span class="chip is-on">${esc(oneLine(filterTitle || linkFilter, 60))}</span><span class="as-hint">filtered to this initiative - press the same chip on a row to open its pane</span></div>`
      : "";
    const tagBar = linkTagBarHtml();
    const addForm = linkAddOpen ? linkFormHtml("new", linkNewDraft) : "";
    const statusLine = linkStatus ? `<div class="links-status${linkStatus.bad ? " is-bad" : ""}" role="status">${esc(linkStatus.text)}</div>` : "";
    host.innerHTML = `<div class="as-group links-shell">
        ${toolbar}
        ${storeLine}
        ${searchRow}
        ${tagBar}
        ${filterLine}
        ${statusLine}
        ${addForm}
        <div class="links-list" data-links-rows>${linkRowsHtml()}</div>
      </div>`;
  }
  function linkFormValues(key) {
    const host = as$("as-links");
    const form = host ? host.querySelector(`[data-links-form="${CSS.escape(String(key))}"]`) : null;
    const val = (field) => String(form?.querySelector(`[data-links-field="${field}"]`)?.value ?? "");
    const picks = form ? [...form.querySelectorAll("[data-links-pick]:checked")].map((el) => String(el.dataset.linksPick || "")) : [];
    const tagPicks = form ? [...form.querySelectorAll("[data-links-tagpick]:checked")].map((el) => String(el.dataset.linksTagpick || "")) : [];
    return {
      present: Boolean(form),
      name: val("name"),
      url: val("url"),
      description: val("description"),
      kind: String(form?.querySelector("[data-links-kind]:checked")?.value || ""),
      initiatives: picks.filter(Boolean),
      tagIds: tagPicks.filter(Boolean),
    };
  }
  // THE FORM ON SCREEN IS THE ANSWER, including its empties. A cleared description and "no initiative pressed" are
  // things the reader can mean, so the draft is read ONLY when the node is gone (a repaint between a keystroke and the
  // press); falling back field by field would silently put back the description or the chips the reader just removed.
  function linkDraftValues(key) {
    const draft = key === "new" ? linkNewDraft : linkEditDrafts.get(String(key)) || null;
    const live = linkFormValues(key);
    if (!live.present) {
      const url = String(draft?.url || "");
      return {
        name: String(draft?.name || ""),
        url,
        description: String(draft?.description || ""),
        kind: String(draft?.kind || "") || linkKindOf(url),
        initiatives: [...(draft?.initiatives || [])],
        tagIds: [...(draft?.tagIds || [])],
      };
    }
    return {
      name: live.name,
      url: live.url,
      description: live.description,
      kind: live.kind || String(draft?.kind || "") || linkKindOf(live.url),
      initiatives: live.initiatives,
      tagIds: live.tagIds,
    };
  }
  async function linkSend(method, route, body) {
    const r = await apiFetch(route, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) }, { timeoutMs: 12000 });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || `HTTP ${r.status}`), { data: d, status: r.status });
    return d;
  }
  async function linkSaveNew() {
    const values = linkDraftValues("new");
    if (!String(values.name).trim()) {
      linkStatus = { text: "a link needs a name - one line saying what it points at", bad: true };
      renderLinks(true);
      return;
    }
    try {
      const d = await linkSend("POST", "/api/links", {
        name: values.name,
        url: values.url,
        description: values.description,
        kind: values.kind,
        initiatives: values.initiatives,
        initiative: values.initiatives[0] || "",
        tagIds: values.tagIds,
      });
      adoptLinks(d);
      linkNewDraft.name = "";
      linkNewDraft.url = "";
      linkNewDraft.description = "";
      linkNewDraft.kind = "";
      linkNewDraft.initiatives = new Set();
      linkNewDraft.tagIds = new Set();
      linkAddOpen = false;
      linkStatus = {
        text: d.duplicate
          ? `that url is already a row - "${String(d.link?.name || "").slice(0, 60)}" took the wording and the initiative`
          : `filed "${String(d.link?.name || "").slice(0, 60)}" as a ${linkKindLabel(d.link?.kind).toLowerCase()}`,
        bad: false,
      };
    } catch (err) {
      linkStatus = { text: String((err && err.message) || err), bad: true };
    }
    renderLinks(true);
  }
  async function linkSaveEdit(id) {
    const values = linkDraftValues(id);
    if (!String(values.name).trim()) {
      linkStatus = { text: "a link needs a name - one line saying what it points at", bad: true };
      renderLinks(true);
      return;
    }
    try {
      const d = await linkSend("PATCH", "/api/links", {
        id,
        name: values.name,
        url: values.url,
        description: values.description,
        kind: values.kind,
        initiatives: values.initiatives,
        tagIds: values.tagIds,
      });
      adoptLinks(d);
      linkEditDrafts.delete(String(id));
      linkEditId = "";
      linkStatus = { text: `saved "${String(d.link?.name || "").slice(0, 60)}"${(d.fields || []).length ? ` - ${d.fields.join(" and ")} changed` : " - the row was already what you sent"}`, bad: false };
    } catch (err) {
      linkStatus = { text: String((err && err.message) || err), bad: true };
    }
    renderLinks(true);
  }
  async function linkPutAway(id) {
    if (String(linkArm) !== String(id)) {
      linkArm = String(id);
      renderLinks(true);
      return;
    }
    try {
      const d = await linkSend("POST", "/api/links/archive", { id });
      adoptLinks(d);
      linkArm = "";
      linkStatus = { text: `put away "${String(d.link?.name || "").slice(0, 60)}" - the Put away view restores it exactly where it was`, bad: false };
    } catch (err) {
      linkStatus = { text: String((err && err.message) || err), bad: true };
    }
    renderLinks(true);
  }
  async function linkRestore(id) {
    try {
      const d = await linkSend("POST", "/api/links/restore", { id });
      adoptLinks(d);
      linkStatus = { text: `restored "${String(d.link?.name || "").slice(0, 60)}"`, bad: false };
    } catch (err) {
      linkStatus = { text: String((err && err.message) || err), bad: true };
    }
    renderLinks(true);
  }
  // CREATE A TAG FROM THIS TAB, through the same registry the Initiatives tab reads. The answer carries the registry
  // document alone, so the tab adopts it without a second read; `initReadAt = 0` makes the Initiatives tab's next
  // read a fresh fold, because its memo still carries the vocabulary from before this press.
  async function linkTagCreate() {
    if (linkTagBusy) return;
    linkTagBusy = true;
    try {
      const d = await linkSend("POST", "/api/links/tags", {
        ident: String(linkTagDraft.ident || "").trim(),
        name: String(linkTagDraft.name || "").trim(),
        color: String(linkTagDraft.color || "").trim() || undefined,
      });
      if (d.registry && linkDoc) linkDoc.tags = d.registry;
      initReadAt = 0;
      linkTagDraft = { ident: "", name: "", color: "" };
      linkTagOpen = false;
      linkStatus = { text: `created the tag "${String(d.tag?.ident || "")}" - it is in the board's one registry, and the Initiatives tab filters by it too`, bad: false };
    } catch (err) {
      linkStatus = { text: String((err && err.message) || err), bad: true };
    } finally {
      linkTagBusy = false;
    }
    renderLinks(true);
  }
  function linkTagToggle(id) {
    const all = linkTagRegistry().map((tag) => tag.id);
    const cur = linkTagSel === null ? new Set(all) : new Set(all.filter((one) => linkTagSel.has(one)));
    if (cur.has(id)) cur.delete(id);
    else cur.add(id);
    linkTagSel = cur;
  }
  // A PRESS ON THE ORDER IS A WRITE TO THE PANEL, and the answer is the settings document itself: the pane adopts it and
  // repaints, so the rows reorder on this frame and every other open tab follows at its next settings event. A refused
  // save says so on the tab's status line and leaves the order where the server still has it; a press on the mode
  // already in force does nothing at all.
  async function linkSortSet(mode) {
    const api = linkRuleApi();
    const want = api && typeof api.sortModeOf === "function" ? api.sortModeOf(mode) : "edited";
    if (want === linkSortMode()) return;
    try {
      const d = await linkSend("POST", "/api/settings/links-sort", { mode: want });
      if (d && d.settings) assistantStateHome().settings = { ...(assistantStateHome().settings || {}), ...d.settings };
      else assistantStateHome().settings = { ...(assistantStateHome().settings || {}), linksSort: want };
      linkStatus = {
        text: `links are drawn ${want === "created" ? "newest filed first" : "newest change first"} - the choice is saved in config.json and comes back on a reload`,
        bad: false,
      };
    } catch (err) {
      linkStatus = { text: `the order could not be saved: ${String((err && err.message) || err)}`, bad: true };
    }
    renderLinks(true);
  }
  function linkEditStart(id) {
    const link = linkFind(id);
    if (!link) return;
    linkArm = "";
    linkStatus = null;
    linkEditDrafts.set(String(id), {
      name: link.name,
      url: link.url,
      description: link.description || "",
      kind: link.kind,
      initiatives: new Set((Array.isArray(link.initiatives) ? link.initiatives : []).map((m) => String(m.id))),
      tagIds: new Set((Array.isArray(link.tagIds) ? link.tagIds : []).map((tid) => String(tid))),
    });
    linkEditId = String(id);
    renderLinks(true);
    as$("as-links")?.querySelector(`[data-links-form="${CSS.escape(String(id))}"] [data-links-field="name"]`)?.focus({ preventScroll: true });
  }
  function linkCopy(id, button) {
    const link = linkFind(id);
    if (!link) return;
    const api = globalThis.wtCopyFull;
    const done = api && typeof api.writeClipboard === "function" ? api.writeClipboard(link.url) : Promise.resolve(false);
    void Promise.resolve(done)
      .catch(() => false)
      .then((ok) => {
        if (!button) return;
        button.textContent = ok ? "copied" : "copy refused";
        button.classList.toggle("is-copied", Boolean(ok));
        globalThis.setTimeout(() => {
          if (assistantStateHome().assistantView?.assistant !== "links") return;
          paintLinkRows();
        }, 1200);
      });
  }

  // THE WAVE'S PRESS SENTENCE (row 1001). public/core/waves-lane.js draws the button and sends the press; the pane
  // owns the read, so the answer is answered here: the initiatives read is forced (the press changed what the next
  // read folds) and the lane repaints from the server's own document. The note carries the route's sentence - the
  // card it started, the permission it parked on, or the reason it did not - so a press is never silent.
  let waveOpenNoticed = false;
  function wireWaveOpenNotice() {
    if (waveOpenNoticed || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    waveOpenNoticed = true;
    const name = String(globalThis.wtWavesLane?.WAVE_OPEN_EVENT || "wtgui:wave-opened");
    document.addEventListener(name, (event) => {
      const d = event && event.detail && typeof event.detail === "object" ? event.detail : {};
      const id = String(d.initiativeId || "");
      if (!id) return;
      const started = Number(d.taskId) > 0 ? `#${Number(d.taskId)}` : "";
      const line = d.ok
        ? d.asked
          ? String(d.why || `${started || "the card"} is parked on a permission card - answer it to start the card`)
          : String(d.why || `opened the wave and started ${started || "its first queued card"}`)
        : String(d.error || "the press could not open the wave");
      initReadAt = 0;
      setInitNote(id, line, !d.ok);
      void loadInitiatives({ force: true }).then(() => renderAssistantInitiatives(true));
    });
  }

  // One listener set for the life of the page, on the pane's own host: its rows are rebuilt constantly, and a listener
  // per row would be a listener per snapshot.
  function wireLinksPane() {
    const host = as$("as-links");
    if (!host || host.dataset.linksWired) return;
    host.dataset.linksWired = "1";
    host.addEventListener("click", (e) => {
      const el =
        e.target && e.target.closest
          ? e.target.closest(
              "[data-links-refresh], [data-links-add], [data-links-away-toggle], [data-links-clearfilter], [data-links-clearall], [data-links-edit], [data-links-away], [data-links-restore], [data-links-cancel], [data-links-save], [data-links-copy], [data-links-chip], [data-links-owner], [data-links-tagtoggle], [data-links-tagclear], [data-links-tagnew], [data-links-tagsave], [data-links-tagcancel], [data-links-tagmode], [data-links-sort]",
            )
          : null;
      if (!el) return;
      // A control answers for itself: the row's own press must not also do anything else.
      e.preventDefault();
      // ---- the order control: a two-state write to the panel's settings, so the rows reorder on this frame --------
      if (el.dataset.linksSort !== undefined) {
        void linkSortSet(String(el.dataset.linksSort || ""));
        return;
      }
      // ---- the tag bar: a filter toggle, its Clear, the any/all switch and the New tag form ---------------------------------
      if (el.dataset.linksTagtoggle !== undefined) {
        linkTagToggle(String(el.dataset.linksTagtoggle || ""));
        renderLinks(true);
        return;
      }
      if (el.dataset.linksTagmode !== undefined) {
        linkTagMode = String(el.dataset.linksTagmode) === "all" ? "all" : "any";
        renderLinks(true);
        return;
      }
      if (el.hasAttribute("data-links-tagclear")) {
        // THE TAG BOUND ONLY: the search box and the initiative chip stay exactly as the reader left them, which is
        // what makes the three controls composable instead of one filter that resets the others.
        if (!linkTagFilterActive()) return;
        linkTagSel = null;
        linkTagMode = "any";
        renderLinks(true);
        return;
      }
      if (el.hasAttribute("data-links-tagnew")) {
        linkTagOpen = !linkTagOpen;
        linkStatus = null;
        renderLinks(true);
        if (linkTagOpen) as$("as-links")?.querySelector("[data-links-tagform] [data-links-tagfield=\"ident\"]")?.focus({ preventScroll: true });
        return;
      }
      if (el.dataset.linksTagsave !== undefined) {
        void linkTagCreate();
        return;
      }
      if (el.hasAttribute("data-links-tagcancel")) {
        linkTagOpen = false;
        linkTagDraft = { ident: "", name: "", color: "" };
        renderLinks(true);
        return;
      }
      if (el.hasAttribute("data-links-owner")) {
        void openLinkQuestion({
          assistantId: el.getAttribute("data-links-owner") || "",
          taskId: el.getAttribute("data-links-task") || "",
          name: el.getAttribute("data-links-name") || "",
          url: el.getAttribute("data-links-url") || "",
        });
        return;
      }
      if (el.dataset.linksChip !== undefined) {
        const api = linkRuleApi();
        const next = api ? api.chipPress({ filter: linkFilter }, el.dataset.linksChip) : { filter: String(el.dataset.linksChip || ""), open: "" };
        linkFilter = next.filter;
        // A second press OPENS the initiative's own pane; the filter is left set, so coming back finds the same list.
        if (next.open) {
          openInitiativeCard(next.open);
          return;
        }
        renderLinks(true);
        return;
      }
      if (el.dataset.linksCopy !== undefined) {
        linkCopy(el.dataset.linksCopy, el);
        return;
      }
      if (el.dataset.linksSave !== undefined) {
        if (String(el.dataset.linksSave) === "new") void linkSaveNew();
        else void linkSaveEdit(String(el.dataset.linksSave));
        return;
      }
      if (el.dataset.linksCancel !== undefined) {
        if (String(el.dataset.linksCancel) === "new") linkAddOpen = false;
        else {
          linkEditDrafts.delete(String(el.dataset.linksCancel));
          linkEditId = "";
        }
        renderLinks(true);
        return;
      }
      if (el.dataset.linksEdit !== undefined) {
        linkEditStart(el.dataset.linksEdit);
        return;
      }
      if (el.dataset.linksAway !== undefined) {
        void linkPutAway(el.dataset.linksAway);
        return;
      }
      if (el.dataset.linksRestore !== undefined) {
        void linkRestore(el.dataset.linksRestore);
        return;
      }
      if (el.hasAttribute("data-links-clearfilter")) {
        if (!linkFilter) return;
        linkFilter = "";
        renderLinks(true);
        return;
      }
      if (el.hasAttribute("data-links-clearall")) {
        linkSearch = "";
        linkFilter = "";
        linkTagSel = null;
        linkTagMode = "any";
        renderLinks(true);
        return;
      }
      if (el.hasAttribute("data-links-away-toggle")) {
        linkAway = !linkAway;
        linkArm = "";
        linkEditId = "";
        renderLinks(true);
        return;
      }
      if (el.hasAttribute("data-links-add")) {
        linkAddOpen = !linkAddOpen;
        linkEditId = "";
        linkStatus = null;
        renderLinks(true);
        if (linkAddOpen) as$("as-links")?.querySelector('[data-links-form="new"] [data-links-field="name"]')?.focus({ preventScroll: true });
        return;
      }
      if (el.hasAttribute("data-links-refresh")) void loadLinks({ force: true });
    });
    // THE SEARCH BOX FILTERS AS THE READER TYPES, and it repaints ONLY the rows and the count: the box itself is the
    // node holding the caret, so a full render here would take the sentence out from under the keystroke.
    host.addEventListener("input", (e) => {
      // THE NEW TAG FORM'S FIELDS. The draft lives in module state so a repaint between a keystroke and the press draws
      // the same words back; nothing here filters, so no repaint is forced.
      const tagField = e.target && e.target.closest ? e.target.closest("[data-links-tagfield]") : null;
      if (tagField) {
        const which = String(tagField.dataset.linksTagfield || "");
        if (which === "ident" || which === "name" || which === "color") linkTagDraft = { ...linkTagDraft, [which]: String(tagField.value ?? "") };
        return;
      }
      const field = e.target && e.target.closest ? e.target.closest("[data-links-field]") : null;
      const form = e.target && e.target.closest ? e.target.closest("[data-links-form]") : null;
      if (field && form) {
        const key = String(form.dataset.linksForm || "");
        const draft = key === "new" ? linkNewDraft : linkEditDrafts.get(key);
        if (draft) draft[field.dataset.linksField] = field.value;
        // A url typed into the add form re-detects its kind until the reader picks one: the pre-fill is the detector's
        // answer, and the reader's own press is the confirmation.
        if (field.dataset.linksField === "url" && key === "new" && !linkNewDraft.kind) {
          const kind = linkKindOf(field.value);
          const radio = form.querySelector(`[data-links-kind][value="${CSS.escape(kind)}"]`);
          if (radio) radio.checked = true;
        }
        return;
      }
      const box = e.target && e.target.closest ? e.target.closest("[data-links-search]") : null;
      if (box) {
        linkSearch = String(box.value || "");
        paintLinkRows();
      }
    });
    // The initiative toggles and the kind radios: a change is the reader's answer, kept in the draft so a repaint that
    // the write forces draws the same form back.
    host.addEventListener("change", (e) => {
      const form = e.target && e.target.closest ? e.target.closest("[data-links-form]") : null;
      if (!form) return;
      const key = String(form.dataset.linksForm || "");
      const draft = key === "new" ? linkNewDraft : linkEditDrafts.get(key);
      if (!draft) return;
      if (e.target.matches?.("[data-links-pick]")) {
        if (!(draft.initiatives instanceof Set)) draft.initiatives = new Set(draft.initiatives || []);
        const id = String(e.target.dataset.linksPick || "");
        if (e.target.checked) draft.initiatives.add(id);
        else draft.initiatives.delete(id);
        return;
      }
      // THE LINK'S OWN TAGS, kept in the same draft so a repaint the write forces draws the same ticks back.
      if (e.target.matches?.("[data-links-tagpick]")) {
        if (!(draft.tagIds instanceof Set)) draft.tagIds = new Set(draft.tagIds || []);
        const tid = String(e.target.dataset.linksTagpick || "");
        if (e.target.checked) draft.tagIds.add(tid);
        else draft.tagIds.delete(tid);
        return;
      }
      if (e.target.matches?.("[data-links-kind]")) draft.kind = String(e.target.value || "");
    });
    host.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (!linkAddOpen && !linkEditId) return;
      e.stopPropagation();
      linkAddOpen = false;
      linkEditDrafts.delete(String(linkEditId));
      linkEditId = "";
      renderLinks(true);
    });
  }

  // ---- the bridge: one agent, no worktree, no queue ------------------------------------------------
  //
  // The Matrix/Element bridge is not a session: it has no thread, no worktree and no queue of its own. It is ONE
  // agent for the panel, so its tab sits beside Role and Watchdog rather than inside an assistant. It talks to the
  // reader on their phone and files work into assistants' queues; what this pane owns is what the reader needs to
  // trust it: the process (pid, liveness, the bridge.env PATH — never a value from that file), the room and its
  // senders, the last messages each way, the policy the reader writes for it, and the failures worth acting on.
  //
  // The pane is painted from GET /api/matrix/status, one answer carrying the bridge, the Element channel, the
  // policy, the bridge's OWN reminder list (with the assistants' watches as a read-only projection) and a fresh
  // gateway probe. That is deliberate: six sections drawn from six requests would disagree about the moment they
  // describe. The policy box and the reminder list are the editable things — the bridge's own, never an
  // assistant's watches — and the policy draft lives outside the DOM so a poll cannot take the reader's words.
  const BRIDGE_POLL_MS = 15_000;
  const BRIDGE_MSG_N = 10;
  const BRIDGE_TEXT_CLIP = 280;
  let bridgeData = null;
  let bridgeErr = "";
  let bridgeAt = 0;
  let bridgeTried = false;
  let bridgeLoading = false;
  let bridgeDraft = null; // the text typed in the policy box; null while it still holds the loaded text
  let bridgeSavedNote = "";
  let bridgePolicyMtime = null;

  const bridgeWhen = (iso) => {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return "—";
    return `${esc(relTime(iso))} ago · ${esc(new Date(t).toLocaleString())}`;
  };
  const bridgeClip = (s, n = BRIDGE_TEXT_CLIP) => {
    const text = String(s == null ? "" : s);
    return text.length > n ? `${text.slice(0, n - 1)}…` : text;
  };
  const bridgeDot = (kind) => `<span class="as-bridge-dot is-${esc(kind)}" aria-hidden="true"></span>`;

  // The health verdict, in one place, because the Connection row and the Alerts row must not disagree. It is
  // ordered by what blocks the bridge first: a missing script cannot be fixed by starting it, and a stale pid is
  // not a running process. An empty room is a refusal, not an assumption — the bridge would launch into nothing.
  function bridgeHealth(b = {}) {
    if (!b.scriptPath) return { kind: "bad", label: "not configured", detail: "no bridge script is set — matrix.scriptPath names it in Settings → Gateway" };
    if (!b.scriptPresent) return { kind: "bad", label: "script missing", detail: `no bridge script at ${b.scriptPath}` };
    if (!b.pythonPath) return { kind: "bad", label: "no interpreter", detail: "matrix.pythonPath is empty, so there is nothing to run the script with" };
    if (!b.pythonPresent) return { kind: "bad", label: "interpreter missing", detail: `no interpreter at ${b.pythonPath}` };
    if (!b.credentialsPresent) return { kind: "bad", label: "bridge.env missing", detail: `no bridge.env at ${b.envPath || "(the script's folder)"} — the bridge would refuse to log in` };
    if (!b.roomId) return { kind: "bad", label: "no room", detail: "matrix.roomId is empty, so a start would launch the bridge into nothing" };
    // A live process is the answer, even if the BOOT spawn failed earlier: the reader may have started it by hand
    // since, and the boot record is history rather than the state of the bridge now.
    if (b.running) return { kind: "ok", label: "alive", detail: `pid ${b.pid}` };
    if (b.boot && b.boot.error) return { kind: "bad", label: "auto-start failed", detail: String(b.boot.error) };
    if (b.stalePid) return { kind: "warn", label: "stopped, stale pid", detail: `pid ${b.stalePid} is a record whose process is gone — a stale record is not a running bridge` };
    return { kind: "warn", label: "stopped", detail: "no live pid is recorded; Start it in Settings → Gateway" };
  }

  async function loadBridge(force = false) {
    if (bridgeLoading) return;
    if (!force && bridgeTried && Date.now() - bridgeAt < BRIDGE_POLL_MS) return;
    bridgeLoading = true;
    bridgeTried = true;
    try {
      const r = await apiFetch("/api/matrix/status");
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      bridgeData = d;
      // The mtime travels with the SAVE as the guard the reader's text was read against. A poll must not quietly
      // refresh it while a draft is in the box: that would let the draft save over a file another writer changed
      // since it was loaded, which is exactly the lost edit the 409 exists to prevent.
      if (bridgeDraft === null) bridgePolicyMtime = d.policy?.mtime ?? null;
      bridgeErr = "";
    } catch (err) {
      bridgeErr = String((err && err.message) || err);
    } finally {
      bridgeLoading = false;
      bridgeAt = Date.now();
      if (assistantStateHome().assistantView?.assistant === "bridge") renderBridge();
    }
  }

  async function refreshBridge() {
    bridgeSavedNote = "";
    await loadBridge(true);
    // The press leaves the caret on this button, inside the pane: the unforced paint in `loadBridge` declines while
    // anything in the pane holds the focus, so the answer the press asked for is drawn here, explicitly.
    renderBridge(true);
  }

  // The draft is the reader's; the loaded text is the server's. A poll may replace the latter but never the former,
  // and "Reload from disk" is the only press that drops a draft.
  function bridgeBoxText() {
    return bridgeDraft !== null ? bridgeDraft : String(bridgeData?.policy?.text ?? "");
  }

  function bridgePolicyPaint() {
    const cap = Number(bridgeData?.policy?.cap) || 0;
    const size = bridgeBoxText().length;
    const el = document.querySelector("[data-as-bridge-size]");
    if (el) {
      el.textContent = cap ? `${size}/${cap} chars` : `${size} chars`;
      el.classList.toggle("is-bad", Boolean(cap && size > cap));
    }
    const save = as$("btn-as-bridge-policy-save");
    if (save) save.disabled = Boolean(cap && size > cap) || !bridgeData;
  }

  async function saveBridgePolicy(button) {
    if (!bridgeData) return;
    const text = String(document.querySelector("#as-bridge-policy-text")?.value ?? "");
    if (button) button.disabled = true;
    try {
      const d = await asPost("/api/matrix/policy", { text, expectMtime: bridgePolicyMtime });
      bridgeData = { ...bridgeData, policy: d };
      bridgePolicyMtime = d.mtime ?? null;
      bridgeDraft = null;
      bridgeSavedNote = `saved — ${d.chars}/${d.cap} characters, source ${d.source}`;
      setErr("as-bridge-policy-err", "");
      renderBridge(true);
    } catch (err) {
      // A refusal (stale, too long, a write failure) keeps the reader's text in the box: the draft is theirs, and
      // replacing it with the old file is how a save gets pressed twice with the wrong copy.
      setErr("as-bridge-policy-err", String((err && err.message) || err));
      bridgeSavedNote = "";
      if (button) button.disabled = false;
    }
  }

  function bridgeMessageHtml(m, dir) {
    const out = dir === "out";
    const status = out ? String(m.status || "?") : (m.bridgeAt ? `read ${m.bridgeAt}` : "read");
    const bad = out && Boolean(m.applyError || (m.send && m.send.ok === false) || ["unsent", "held"].includes(m.status));
    const when = out ? m.sentAt || m.at || m.editedAt : m.at;
    const n = out && m.n ? ` · wait ${esc(String(m.n))}` : "";
    const failure = bad
      ? `<div class="as-bridge-fail">${esc(m.send?.error || m.applyError || "NOT DELIVERED — the bridge refused the message")}</div>`
      : "";
    const clipped = m.clipped && !out ? `<div class="as-hint">clipped — this pane keeps a recent-events view, never the room's transcript</div>` : "";
    return `<div class="as-bridge-msg is-${dir}${bad ? " is-bad" : ""}">
      <div class="as-bridge-msg-head"><b>${out ? "OUT" : "IN"}</b><span>${esc(status)}${n}</span><span class="as-ago">${bridgeWhen(when)}</span></div>
      <div class="as-bridge-msg-text">${esc(bridgeClip(m.text))}</div>${failure}${clipped}
    </div>`;
  }

  function renderBridge(force = false) {
    const host = as$("as-bridge");
    if (!host) return;
    // A poll must never take the reader's caret out of the policy box. The reader's own press (Reload, Save,
    // Refresh) is forced and lands where they are looking.
    if (!force && typingInside("#as-bridge")) return;
    if (!bridgeTried) {
      host.innerHTML = `<div class="as-empty">reading the bridge…</div>`;
      void loadBridge();
      return;
    }
    if (!bridgeData) {
      host.innerHTML = `<div class="as-empty">could not read the bridge: ${esc(bridgeErr || "no answer")} <button type="button" id="btn-as-bridge-refresh">Refresh</button></div>`;
      return;
    }
    const b = bridgeData.bridge || {};
    const el = bridgeData.element || {};
    const gw = bridgeData.gateway || {};
    const policy = bridgeData.policy || {};
    const activity = el.activity || {};
    const health = bridgeHealth(b);
    const allow = b.senderAllowList || {};
    const allowText = allow.mode === "room"
      ? allow.roomId
        ? `any member of ${allow.roomId}`
        : "no room set — nobody can reach it"
      : (Array.isArray(allow.senders) && allow.senders.length ? allow.senders.join(", ") : "none configured");
    const allowKind = allow.roomId ? (allow.mode === "room" ? "" : "ok") : "bad";
    const row = (label, value, kind = "", title = "") =>
      `<div class="as-bridge-row"><span class="as-bridge-k">${esc(label)}</span><span class="as-bridge-v${kind ? ` is-${esc(kind)}` : ""}"${title ? ` title="${esc(title)}"` : ""}>${value}</span></div>`;

    // CONNECTION. The pid is the live one, never the pid file's contents; the env row is the PATH and a boolean,
    // never a value from the file. "Last successful" reads the channel's own records, so a held or failed message
    // cannot be shown as a send.
    const connection = `<section class="as-bridge-sec" data-as-bridge-sec="connection" id="as-bridge-connection">
      <h5>Connection <span class="as-hint">the process, the room, and what last went each way</span></h5>
      <div class="as-bridge-rows">
        ${row("process", `${bridgeDot(health.kind)}<b>${esc(health.label)}</b>${b.running ? ` · pid ${esc(String(b.pid))}` : ""}`, health.kind === "ok" ? "ok" : health.kind, health.detail)}
        ${row("pid", b.running ? esc(String(b.pid)) : b.stalePid ? `stale ${esc(String(b.stalePid))} — that process is gone` : "none running", b.running ? "ok" : b.stalePid ? "warn" : "", b.running ? "the OS says this pid is alive; the pid file is not the answer" : "no live process is recorded")}
        ${row("bridge.env", `<code>${esc(b.envPath || "(no script configured — no path to show)")}</code> · ${b.credentialsPresent ? "present" : "MISSING"}`, b.credentialsPresent ? "" : "bad", "the PATH only. The panel never opens this file, so no password can reach this page, a route or a log line.")}
        ${row("room", b.roomId ? esc(b.roomId) : "NO ROOM SET — Start refuses until matrix.roomId names one", b.roomId ? "" : "bad", "MATRIX_ROOM_ID: the one room the bridge serves")}
        ${row("sender allow-list", esc(allowText), allowKind, allow.detail || "the bridge serves one room and obeys any member of it; there is no per-sender list")}
        ${row("last successful send", activity.lastSentAt ? `${bridgeWhen(activity.lastSentAt)}${activity.lastSentN ? ` · wait ${esc(String(activity.lastSentN))}` : ""}` : "none recorded since this panel started", "", "a message the bridge actually took, from the channel's own send record")}
        ${row("last successful receive", activity.lastReceivedAt ? bridgeWhen(activity.lastReceivedAt) : "none recorded since this panel started", "", "the last line the panel read from the bridge's own log")}
      </div>
    </section>`;

    // MESSAGES. Newest ten each way, clipped, and nothing more: the store caps both directions, so this pane is
    // structurally incapable of drawing a room transcript. A failed send is red and names the refusal.
    const inbound = (Array.isArray(el.inbound) ? el.inbound : []).slice(0, BRIDGE_MSG_N);
    const outbound = (Array.isArray(el.messages) ? el.messages : []).slice(0, BRIDGE_MSG_N);
    const messages = `<section class="as-bridge-sec" data-as-bridge-sec="messages" id="as-bridge-messages">
      <h5>Messages <span class="as-hint">the last ${BRIDGE_MSG_N} each way · failures highlighted · never the room's transcript</span></h5>
      <div class="as-bridge-grouphead">Inbound <span class="as-hint">${el.counts?.inbound ?? 0} read since this panel started</span></div>
      ${inbound.length ? inbound.map((m) => bridgeMessageHtml(m, "in")).join("") : `<div class="as-empty">nothing received since this panel started</div>`}
      <div class="as-bridge-grouphead">Outbound <span class="as-hint">${el.counts?.failed ?? 0} failure${(el.counts?.failed ?? 0) === 1 ? "" : "s"} on record</span></div>
      ${outbound.length ? outbound.map((m) => bridgeMessageHtml(m, "out")).join("") : `<div class="as-empty">nothing sent from this panel yet</div>`}
    </section>`;

    // POLICY. The whole textarea is the file; the path, the source and the size are the reader's evidence for what
    // a turn would carry. Panel text wins over the environment default — the precedence is the server's, and this
    // line says which side of it is in force.
    const boxText = bridgeBoxText();
    const cap = Number(policy.cap) || 0;
    const over = Boolean(cap && boxText.length > cap);
    const sourceLine = policy.saved && !policy.panelChars
      ? `a saved policy that is empty — ${policy.source === "env" ? `${esc(policy.envVar || "WTGUI_MATRIX_POLICY")} is in force` : "the template is in force"}`
      : policy.source === "panel"
        ? `your saved copy · ${esc(String(policy.panelChars || boxText.length))} chars on disk`
        : policy.source === "env"
          ? `${esc(policy.envVar || "WTGUI_MATRIX_POLICY")} is in force — no panel text has been saved`
          : "the panel's template — nothing saved yet";
    const policySec = `<section class="as-bridge-sec" data-as-bridge-sec="policy" id="as-bridge-policy">
      <h5>Policy <span class="as-hint">how you want to be spoken to · saved in the panel, injected into the bridge turn</span></h5>
      <div class="as-help">Tone, when it may ping your phone, quiet hours, and which assistant to route to. Your text
      here wins over <code>WTGUI_MATRIX_POLICY</code> (the environment default); a save replaces the whole file. The
      bridge's credentials do not belong anywhere on this page — the path above is all the panel knows about them.</div>
      <div class="as-charter-meta">
        <code class="as-charter-path" title="${esc(policy.path || "")}">${esc(policy.path || "…")}</code>
        <span class="as-hint">${esc(sourceLine)}</span>
        <span class="as-hint" data-as-bridge-size>${boxText.length}/${cap || "?"} chars</span>
        <span class="as-hint">${policy.mtimeIso ? `last written ${esc(relTime(policy.mtimeIso))} ago` : "not saved yet"}</span>
      </div>
      <textarea class="as-note-box as-charter-box as-bridge-policy-box" id="as-bridge-policy-text" rows="12" spellcheck="false" placeholder="how the bridge should speak to you…">${esc(boxText)}</textarea>
      ${over ? `<div class="as-ask is-bad" role="status"><b>${boxText.length.toLocaleString()} characters</b> — ${(boxText.length - cap).toLocaleString()} over the ${cap.toLocaleString()}-character cap. The panel refuses a save this size: shorten it first.</div>` : ""}
      <div class="as-actions">
        <button id="btn-as-bridge-policy-save" type="button" class="primary"${bridgeData && !over ? "" : " disabled"}>Save policy</button>
        <button id="btn-as-bridge-policy-reload" type="button" title="read the file again and drop anything typed in the box">Reload from disk</button>
        <span class="as-hint" data-as-bridge-note>${esc(bridgeSavedNote)}</span>
        <span class="as-err" id="as-bridge-policy-err"></span>
      </div>
      <div class="as-help">Stored in the panel's state folder, served at <code>GET /api/matrix/policy</code> for the
      bridge turn to carry. Nothing here is sent to the room by pressing Save.</div>
    </section>`;

    // REMINDERS. The bridge's OWN list — not an assistant's watches. The panel stores it (POST
    // /api/matrix/reminders), the bridge reads it on every turn, and completing one stamps the row rather than
    // moving a card between states. There is no queue section here by design: work the bridge files belongs to an
    // assistant's queue, and a second queue would be a place for a job to disappear into.
    const rem = bridgeData.reminders || {};
    const remList = Array.isArray(rem.reminders) ? rem.reminders : [];
    const openRem = remList.filter((r) => !r.doneAt);
    const doneRem = remList.filter((r) => r.doneAt);
    const reminderRow = (r) => `<div class="as-bridge-reminder${r.doneAt ? " is-done" : ""}">
      <button type="button" class="as-bridge-check" data-as-bridge-reminder="${esc(r.id)}" data-as-bridge-act="${r.doneAt ? "open" : "done"}" title="${r.doneAt ? "reopen this reminder" : "mark this reminder done"}">${r.doneAt ? "✓" : "○"}</button>
      <span class="as-bridge-reminder-text">${esc(r.text)}</span>
      ${r.due ? `<span class="as-hint">due ${esc(r.due)}</span>` : ""}
      <button type="button" class="as-bridge-remove" data-as-bridge-reminder="${esc(r.id)}" data-as-bridge-act="remove" title="delete this reminder">×</button>
    </div>`;
    const remindersSec = `<section class="as-bridge-sec" data-as-bridge-sec="reminders" id="as-bridge-reminders">
      <h5>Reminders <span class="as-hint">the bridge's own list · ${openRem.length} open · ${doneRem.length} done · never a queue</span></h5>
      <div class="as-help">Not an assistant's watch: a reminder has no thread and wakes nobody, and the bridge keeps
      <b>no task queue</b> of its own — work it files goes into an assistant's queue. The bridge reads this list on
      every turn at <code>GET /api/matrix/reminders</code>; the panel is the only writer.</div>
      <div class="as-bridge-reminders">${remList.length ? [...openRem, ...doneRem].map(reminderRow).join("") : `<div class="as-empty">nothing on the list</div>`}</div>
      <div class="as-actions">
        <input type="text" id="as-bridge-reminder-text" class="as-bridge-reminder-input" placeholder="remind me to…" maxlength="500" />
        <input type="text" id="as-bridge-reminder-due" class="as-bridge-reminder-due" placeholder="when (optional)" />
        <button type="button" id="btn-as-bridge-reminder-add">Add reminder</button>
        <span class="as-err" id="as-bridge-reminder-err"></span>
      </div>
    </section>`;

    // WATCHES. The assistants' list, projected by the panel and READ ONLY on this page: the bridge may mention one
    // on the phone, and neither the page nor the bridge may create, complete or delete one. There is no control in
    // this section on purpose — an edit belongs in the assistant's own Watches sub-tab, where the owner is known.
    const watchList = Array.isArray(rem.watches) ? rem.watches : [];
    const watchesSec = `<section class="as-bridge-sec" data-as-bridge-sec="watches" id="as-bridge-watches">
      <h5>Watches <span class="as-hint">the assistants' own · READ ONLY here · ${watchList.length} shown</span></h5>
      <div class="as-help">${esc(rem.watchesNote || "the assistants' watches are read-only here — the bridge may mention one, never write one")}.
      A watch names a thread and wakes the assistant that owns it; the bridge only gets to read the projection.</div>
      <div class="as-bridge-rows">${watchList.length
        ? watchList.map((w) => row(
          esc(w.assistantId || "assistant-1"),
          `${bridgeDot(w.state === "done" ? "ok" : "warn")}${esc(w.title || "(no title)")}${w.state ? ` · ${esc(w.state)}` : ""}${w.thread ? ` · <code>${esc(w.thread)}</code>` : ""}`,
          "",
          "read-only — the bridge cannot write this",
        )).join("")
        : `<div class="as-empty">no assistant is watching anything right now</div>`}</div>
    </section>`;

    // ALERTS. Three questions, in the order they block: is the bridge healthy, can the panel reach the gateway a
    // turn would run on, and has anything it sent failed? A quiet row says so rather than leaving a section blank.
    const gatewayKind = gw.reachable === true ? "ok" : gw.reachable === false ? "bad" : "warn";
    const gatewayDetail = gw.reachable === true
      ? `reachable at ${gw.url || "the gateway"}${gw.checkedAt ? ` · checked ${esc(relTime(new Date(gw.checkedAt).toISOString()))} ago` : ""}`
      : gw.reachable === false
        ? String(gw.error || "the gateway did not answer")
        : "not checked yet";
    const failures = Array.isArray(el.failures) ? el.failures : [];
    const failureRows = failures.length
      ? failures.map((f) => `<div class="as-bridge-alert is-bad">${bridgeDot("bad")}<b>${esc(String(f.kind || "send"))} failed</b><span>${esc(f.error || "no reason recorded")}${f.n ? ` · wait ${esc(String(f.n))}` : ""}</span><span class="as-ago">${bridgeWhen(f.at)}</span></div>`).join("")
      : `<div class="as-bridge-alert is-ok">${bridgeDot("ok")}<b>no send failures</b><span>nothing has failed to leave since this panel started</span></div>`;
    const alerts = `<section class="as-bridge-sec" data-as-bridge-sec="alerts" id="as-bridge-alerts">
      <h5>Alerts <span class="as-hint">bridge health · gateway reachability · send failures</span></h5>
      <div class="as-bridge-alert is-${esc(health.kind)}">${bridgeDot(health.kind)}<b>bridge ${esc(health.label)}</b><span>${esc(health.detail)}</span></div>
      <div class="as-bridge-alert is-${esc(gatewayKind)}">${bridgeDot(gatewayKind)}<b>gateway ${gatewayKind === "ok" ? "reachable" : gatewayKind === "bad" ? "unreachable" : "not checked"}</b><span>${esc(gatewayDetail)}</span></div>
      ${failureRows}
    </section>`;

    host.innerHTML = `
      <div class="as-bridge-head">
        <div>
          <h4>Bridge</h4>
          <div class="as-help">The Matrix/Element bridge is an agent with <b>no worktree and no queue</b>: it talks to
          you on your phone and files work into assistants' queues. Its sections are connection, messages, the
          policy you write for it, the reminders it keeps, the assistants' watches it may mention (read-only), and
          alerts — there is no queue section, because the queue belongs to the assistants it files into.</div>
        </div>
        <button type="button" id="btn-as-bridge-refresh" title="read the bridge, the room, the policy, the reminders and the gateway again">Refresh</button>
      </div>
      ${connection}${messages}${policySec}${remindersSec}${watchesSec}${alerts}`;
  }

  // ---- the hard restart: one assistant, a fresh thread, two presses -------------------------------
  //
  // The row's three states are all in the markup and toggled with `hidden`, never swapped: this pane is rebuilt on
  // every snapshot, and a button that replaces itself mid-click is how a drawer closes under the press. The armed
  // state lives in the float's `hardRestartArmed` set, so a repaint between the two presses keeps the question up.
  //
  // The first press does NOTHING but arm: it sets the flag, and the flag is the whole effect. Only the second press
  // calls the route. That is the contract the reader asked for — one click arms, a second "Are you sure?" click does
  // it — and it is why this is not `window.confirm`, which the browser can suppress.
  function hardRestartRowHtml(id, rec, { armed = false, note = "", live = false } = {}) {
    const now = String(rec?.threadId || "");
    const was = Array.isArray(rec?.previousThreads) && rec.previousThreads.length ? rec.previousThreads[0] : "";
    const from = was && was !== now ? `${esc(was)} → ` : "";
    return `
      <div class="as-group" data-as-hardrestart-group="${esc(id)}">
        <h4>Hard restart — a fresh thread for this assistant</h4>
        <div class="as-help">Clears THIS assistant's carried thread context and starts a fresh Hermes thread for it, so
        its next turn is the first turn of a new session and nothing of the old conversation comes with it. It moves
        <code>${from}${esc(now)}</code>; its queue, watches, charter, rules, settings and alerts are kept. The panel and
        the gateway are <b>not</b> restarted, and no other assistant's thread is touched.
        ${live ? "A turn is running — stop it first; a hard restart never moves the thread under a live run." : ""}</div>
        <div class="as-line">
          <button type="button" data-as-hardrestart="${esc(id)}" title="clear this assistant's carried thread context and start a fresh Hermes thread — no panel restart, no gateway restart"${armed ? " hidden" : ""}>Hard restart</button>
          <button type="button" data-as-hardrestart-cancel="${esc(id)}" title="keep the thread it has now"${armed ? "" : " hidden"}>Cancel</button>
          <button type="button" data-as-hardrestart-go="${esc(id)}" title="the second press does it: this assistant moves to a new thread now"${armed ? "" : " hidden"}>Are you sure? Start a fresh thread</button>
          <span class="as-hint" data-as-hardrestart-note="${esc(id)}">${esc(note || `thread ${now}${live ? " · a turn is running — stop it first" : ""}`)}</span>
          <span class="as-err" id="as-hardrestart-err-${esc(String(id).replace(/^assistant-/, ""))}"></span>
        </div>
      </div>`;
  }
  // ---- end the hard restart -----------------------------------------------------------------------

  // ---- delete one assistant: two presses, an archive, and the bottom of its Settings tab ----------
  //
  // The destructive pair the hard restart does not cover: a hard restart KEEPS every file, a delete takes
  // the assistant out of the roster. Drawn only for Assistant #2 and up (#1 is the panel's own session and
  // the route refuses it by name), and the second press names the assistant and exactly what goes: its
  // record, its queue, its charter and its notes, which are archived rather than erased.
  //
  // The armed state lives in the float's `deleteArmed` map, not on the button: this pane is rebuilt on every
  // snapshot, and a DOM flag would be replaced under the reader's second press. The map holds the DRY RUN's
  // plan, so the confirmation can name the archive folder the real press will write.
  function deleteRowHtml(id, rec, { first = false, armed = false, plan = null, note = "" } = {}) {
    // Assistant #1 is the panel's own session: the row is not drawn at all, and the route refuses it by name.
    if (first) return "";
    const n = String(id).replace(/^assistant-/, "");
    const who = rec?.name || `Assistant #${n}`;
    const at = String(plan?.archive?.dir || "");
    const goes = Array.isArray(plan?.removes) && plan.removes.length ? plan.removes.join(", ") : "record.json, queue.json, charter.md, notes.md";
    return `
      <div class="as-group as-delete" data-as-delete-group="${esc(id)}">
        <h4>Delete this assistant</h4>
        <div class="as-help">Takes <b>${esc(who)}</b> out of the roster and off this float's tab row. Its <b>record</b>,
        its <b>queue</b>, its <b>charter</b> and its <b>notes</b> are copied to a timestamped folder under the panel's
        state directory — not deleted. Its Hermes thread and its transcript stay with the gateway. A live run or an
        open queue row refuses the delete and says which one; Assistant #1 is the panel's own and has no row here.</div>
        <div class="as-line">
          <button type="button" class="as-danger" data-as-delete="${esc(id)}" title="delete ${esc(who)} — two presses, and the second names exactly what is removed"${armed ? " hidden" : ""}>Delete ${esc(who)}…</button>
          <button type="button" data-as-delete-cancel="${esc(id)}" title="keep ${esc(who)} and close this question"${armed ? "" : " hidden"}>Cancel</button>
          <button type="button" class="as-danger" data-as-delete-go="${esc(id)}" title="the second press does it: ${esc(who)}'s record, queue, charter and notes are archived and it leaves the roster"${armed ? "" : " hidden"}>Delete ${esc(who)} and archive its record, queue, charter and notes</button>
          <span class="as-hint" data-as-delete-note="${esc(id)}">${esc(note)}</span>
        </div>
        ${armed ? `<div class="as-help" data-as-delete-what="${esc(id)}">Second press: removes <b>${esc(who)}</b> from the roster and archives <b>${esc(goes)}</b>${at ? ` to <code>${esc(at)}</code>` : ""}. Nothing is erased.</div>` : ""}
        <div class="as-err" id="as-delete-err-${esc(n)}"></div>
      </div>`;
  }
  // ---- end delete one assistant -------------------------------------------------------------------

  // ---- the gateway profile this assistant's runs are served by -----------------------------------
  //
  // THE NAMES COME FROM THE SERVER, AND THE SERVER READS THEM AT USE TIME. `GET /api/assistant/gateway-profiles`
  // answers the live gateway's `served_profiles` (lib/gateway-profile.js) and the panel keeps no roster of its own:
  // a profile directory that merely exists on disk is not a name, and a profile the gateway stopped serving is not
  // one either. The read is asked for when the control is drawn and again on the field's own press, which is
  // "at use time" for a picker; the short memo below is what keeps a pane that repaints on every board frame from
  // asking once per frame. `fresh` bypasses the memo, and the field's own press is what passes it.
  const GATEWAY_MEMO_MS = 3_000;
  const gatewayServed = { at: 0, served: null, keyed: {}, listener: "", error: "", inFlight: null };
  // WHAT THE READER HAS DONE IN THIS GROUP, kept across a repaint. The pane is rebuilt on every board frame, so a
  // Test's answer and an unsaved choice would otherwise vanish within a second of being made. An entry is
  // `{ pick, note, ok }`: `pick` is the name in the field when it differs from the saved one, `note`/`ok` are the
  // last Test's sentence and verdict. It lives as long as the page does - a reload starts with nothing to remember -
  // and it is keyed by assistant, so #2's answer is never drawn under #1's field. Same lifetime and same reason as
  // the `host.dataset` notes beside it.
  const gatewayField = new Map();

  async function loadGatewayServed({ fresh = false } = {}) {
    if (!fresh && gatewayServed.served !== null && Date.now() - gatewayServed.at < GATEWAY_MEMO_MS) return gatewayServed;
    if (gatewayServed.inFlight) return gatewayServed.inFlight;
    gatewayServed.inFlight = (async () => {
      try {
        const r = await apiFetch("/api/assistant/gateway-profiles", {}, { timeoutMs: 6000 });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        gatewayServed.served = Array.isArray(d.served) ? d.served.map((n) => String(n)) : [];
        gatewayServed.keyed = d.keyed && typeof d.keyed === "object" ? d.keyed : {};
        gatewayServed.listener = String(d.listener || "");
        gatewayServed.error = "";
      } catch (err) {
        // A read that failed is not an empty served set: the select keeps whatever it drew and the line under it
        // says the read failed, rather than a picker that silently offers only `default`.
        gatewayServed.error = String((err && err.message) || err);
      } finally {
        gatewayServed.at = Date.now();
        gatewayServed.inFlight = null;
      }
      return gatewayServed;
    })();
    return gatewayServed.inFlight;
  }

  // The stored field, with ONE spelling of the listener's own profile: "" is what the resolver reads as default, and
  // a file that holds "default" (a hand edit, or the served list's own entry picked) is the same door. An unsaved
  // choice the reader made in this pane wins over the stored value, so a repaint does not move the field back and a
  // Test keeps describing the profile whose name it is under.
  function gatewayProfileValue(id) {
    const held = gatewayField.get(id);
    const raw = held && held.pick !== undefined ? String(held.pick) : String(((assistantStateHome().assistant || {}).gatewayProfile || {})[id] || "");
    return raw === "default" ? "" : raw;
  }

  function gatewayOptionsHtml(id) {
    const stored = gatewayProfileValue(id);
    const served = Array.isArray(gatewayServed.served) ? gatewayServed.served : [];
    // `default` is the listener's own profile: Hermes serves it at the base with no `/p/` prefix and needs no entry
    // in the served list, so it is offered by rule. Every other name is offered ONLY because the list named it.
    const rows = [{ value: "", label: "default - the listener's own profile (no /p/ prefix)" }];
    for (const name of served) {
      if (name === "default") continue;
      const noKey = gatewayServed.keyed && gatewayServed.keyed[name] === false;
      rows.push({ value: name, label: noKey ? `${name} - no API_SERVER_KEY in its .env` : name });
    }
    // A STORED NAME THAT IS NOT SERVED IS SHOWN, NOT SWAPPED FOR default. The resolver refuses it by name, and a
    // picker that quietly drew the default would hide the one fact the reader has to see: this choice cannot run.
    if (stored && !rows.some((r) => r.value === stored)) rows.push({ value: stored, label: `${stored} - not served by the gateway now` });
    return rows.map((r) => `<option value="${esc(r.value)}"${r.value === stored ? " selected" : ""}>${esc(r.label)}</option>`).join("");
  }

  // The line under the control: which names were served when the read last answered, or why it did not.
  function gatewayServedLine() {
    if (gatewayServed.error) return `the served set could not be read: ${gatewayServed.error}`;
    if (gatewayServed.served === null) return "reading the live served set ...";
    const names = gatewayServed.served.slice();
    return `served now: ${names.length ? names.join(", ") : "(the gateway publishes none)"}${gatewayServed.listener ? ` at ${gatewayServed.listener}` : ""}`;
  }

  // The pane's group. Drawn with whatever the last read answered, then repainted by `paintGatewayRoster` - so the
  // first paint after a page load says "reading" for the moment the fetch takes rather than guessing.
  function gatewayProfileGroupHtml(id) {
    const n = String(id).replace(/^assistant-/, "");
    const who = sessionById(id)?.name || `Assistant #${n}`;
    // The last Test's answer, drawn from the field's own memory so a repaint does not wipe it. The class is the
    // verdict; the sentence is always the server's.
    const held = gatewayField.get(id) || {};
    const note = String(held.note || "");
    const noteClass = held.ok === true ? "as-hint is-ok" : held.ok === false ? "as-hint is-bad" : "as-hint";
    return `
      <div class="as-group" data-as-gwgroup="${esc(id)}">
        <h4>Its gateway profile</h4>
        <div class="as-help">The Hermes gateway profile THIS assistant's runs are served by. The names are the ones the
        live gateway publishes in <code>gateway_state.json</code> <code>served_profiles</code>, read when this pane is
        drawn and again when the field is pressed - the panel keeps no roster of its own, and a profile the gateway
        does not serve is never offered. <b>default</b> is the listener's own profile at the base; every other name is
        served at <code>/p/&lt;name&gt;</code>. <b>Test</b> asks the profile in the field for its <code>/health</code>
        and <code>/v1/capabilities</code> and prints the status each one actually gave; a <b>401</b> from a profile
        whose <code>.env</code> carries no key is that profile's correct answer and is shown as a refusal, not as a
        tick. This control writes one name on ${esc(who)}'s own settings file. It never writes a profile's
        <code>.env</code> and never shows its key.</div>
        <div class="as-line">
          <label title="the profile this assistant's runs are posted to - stored on its own settings file and resolved against the live served set at the next run">profile
            <select id="as-gw-${esc(n)}" data-as-gwpick="${esc(id)}" title="the names are the live gateway's served_profiles; default is the listener's own profile">${gatewayOptionsHtml(id)}</select></label>
          <button type="button" class="primary" data-as-gwsave="${esc(id)}" title="save this choice on ${esc(who)}'s settings file - the next run resolves it against the served set, and a name the gateway stopped serving is refused by name">Save profile</button>
          <button type="button" data-as-gwtest="${esc(id)}" title="ask the profile in this field for /health and /v1/capabilities and print what came back - a 401 from a profile with no key is reported as the refusal it is">Test</button>
          <span class="as-hint" id="as-gwstate-${esc(n)}" data-as-gwstate="${esc(id)}">${esc(gatewayServedLine())}</span>
        </div>
        <div class="as-line"><span class="${noteClass}" id="as-gwstatus-${esc(n)}" data-as-gwstatus="${esc(id)}">${esc(note)}</span></div>
        <div class="as-err" id="as-gw-err-${esc(n)}"></div>
      </div>`;
  }

  // Fill the select from the live set without touching the rest of the pane (a full repaint while the reader is
  // looking at the field would take the box out from under them). The choice on screen is kept when the new list
  // still carries it, and `gatewayOptionsHtml` re-adds it when it does not.
  //
  // THE OPTIONS ARE NOT REPLACED WHILE THE FIELD HAS FOCUS: a native select's popup is open at that moment, and
  // rewriting its <option> list under it closes the list the reader is reading. The line below is still updated, and
  // the next paint - the pane repaints on every board frame - draws the fresh names.
  async function paintGatewayRoster(id) {
    const n = String(id).replace(/^assistant-/, "");
    await loadGatewayServed();
    const sel = as$(`as-gw-${n}`);
    if (sel && document.activeElement !== sel) {
      const keep = String(sel.value ?? "");
      sel.innerHTML = gatewayOptionsHtml(id);
      if (keep) sel.value = keep;
    }
    const line = as$(`as-gwstate-${n}`);
    if (line) line.textContent = gatewayServedLine();
  }

  // ---- end the gateway profile ----------------------------------------------------------------

  // ONE ASSISTANT'S OWN SETTINGS.
  //
  // Every control drawn here is read through `settingsFor(id)` in lib/assistant.js out of that assistant's own
  // file. Assistant #1's are the live settings object the panel booted with; a second assistant's come from the
  // server's per-assistant map, so a pane can never silently borrow #1's values — the bug this tab replaces.
  // What is deliberately NOT drawn: the pass clock, the command audit and the per-rule escalation table. The panel
  // runs ONE sentry, so those are the Watchdog tab's, and a second copy here would be two controls for one value.
  // THE SWEEP CLOCK, DRAWN READ-ONLY, AND WHERE ITS WRITER IS (reader rows 1110, 1111 and 1112). The sweep's
  // floor, ceiling and backoff ARE the one interval control (row 1111: "why do we get both settings?"), and the
  // ONE WRITER for them is Settings > General's sweep row - the row reader row 1110 moved them to, where the
  // settings search finds them. This pane draws the clock those numbers make, read-only, with the line saying
  // where they are edited, so the reader sees the values beside the heartbeat and the wake-at row without a
  // second writer existing. The wake-at row below is this pane's own writer: the daily clock.
  function sweepCadenceFieldsHtml(id, rec) {
    const n = String(id).replace(/^assistant-/, "");
    const val = (v, d) => esc(v === null || v === undefined || v === "" ? `${d} (default)` : String(v));
    return `
        <div class="as-line" id="as-sweep-clock-${esc(n)}" data-as-sweepclock="${esc(id)}" title="the sweep's floor, ceiling and backoff as they read now - read-only here; the writer is Settings > General's sweep row, where the settings search finds them">
          <span class="as-hint">the clock: floor <b>${val(rec?.queueSweepMinMinutes, 30)}</b> min, ceiling <b>${val(rec?.queueSweepMaxMinutes, 180)}</b> min, backoff <b>${val(rec?.queueSweepBackoff, "1.00")}</b> - read-only, <b>edited in Settings &gt; General</b> (search "sweep" there): its one writer. A sweep that starts or handles work returns to the floor; only a look that finds nothing to start multiplies by the backoff.</span>
        </div>`;
  }

  // THE DAILY CLOCK (reader row 1112). Local wall-clock times, at most six, each fired once a day: at that time
  // the assistant resets its sweep interval to its floor and looks at its queue immediately, catching up at the
  // next sentry tick if the panel or the assistant was busy at that minute. A time input, an Add, and a Remove
  // per time; every press posts the WHOLE list through the same profile route the settings row's save uses,
  // because the list is one field.
  function wakeTimesFieldsHtml(id, rec) {
    const n = String(id).replace(/^assistant-/, "");
    const who = esc(rec?.name || "this assistant");
    const times = Array.isArray(rec?.wakeTimes) ? rec.wakeTimes : [];
    const chips = times.length
      ? times
          .map(
            (t) =>
              `<span class="as-wake-at"><b>${esc(t)}</b> <button type="button" class="as-wake-remove" data-as-waketimerm="${esc(id)}" data-as-waketake="${esc(t)}" title="remove ${esc(t)} from ${who}'s daily clock">Remove</button></span>`,
          )
          .join(" ")
      : `<span class="as-hint">no wake times yet - add one on the left</span>`;
    return `
        <div class="as-line">
          <label title="a LOCAL 24-hour wall-clock time, HH:MM - at this minute the assistant's sweep interval goes back to its floor and its queue is read, once a day">wake at
            <input type="time" id="as-waketime-${esc(n)}" data-as-waketimebox="${esc(id)}" title="24-hour HH:MM, local time - the assistant resets its sweep interval to its floor and looks at its queue at this minute, once a day"></label>
          <button type="button" data-as-waketimeadd="${esc(id)}" title="add this time to ${who}'s daily clock - saved through the profile route, at most six times per assistant">Add</button>
          ${chips}
        </div>
        <div class="as-line"><span class="as-hint" id="as-waketime-note-${esc(n)}">At this local time the assistant resets its sweep interval to its floor and looks at its queue immediately, once a day, catching up if the panel or the assistant was busy at that minute.</span></div>
        <div class="as-err" id="as-waketime-err-${esc(n)}"></div>`;
  }

  function renderAssistantSettings(id = activeSessionId(), force = false) {
    const host = hostFor(id, "settings");
    if (!host || !assistantStateHome().assistant) return;
    if (!force && typingInside(`#${paneIdFor(id, "settings")}`)) return;
    const a = assistantStateHome().assistant;
    const first = id === FIRST_ASSISTANT;
    const rec = sessionById(id);
    const s = first ? a.settings : (a.assistantSettings || {})[id] || {};
    const autonomy = a.autonomy || ["draft", "auto-safe", "auto"];
    const autonomyLabel = {
      draft: "draft only — nothing is sent without my click",
      "auto-safe": "auto-safe — send what the assistant writes",
      auto: "auto — send any draft it has text for",
    };
    const { agg, knobs } = heldSets(a);
    const dis = (key) => (knobs.has(key) ? ' disabled title="aggressive mode holds this setting — switch it off with the ⚡ Aggressive switch above to change it"' : "");
    const owned = new Set(Object.keys(a.settingScope || {}).filter((k) => !ownsWatchdog(k)));
    const n = String(id).replace(/^assistant-/, "");
    const nameOf = (x) => sessionById(x)?.name || String(x);
    // The escalation list, in the order the reader put it, minus this assistant itself (it can never hand a subject
    // to itself) and minus the assistants this one already names.
    const escList = ((a.escalateTo || {})[id] || []).filter((x) => x !== id);
    const escOthers = assistantIds().filter((x) => x !== id && !escList.includes(x));
    // The UNCONDITIONAL HEARTBEAT (`wakeEveryMinutes`), which the cadence group below writes. 0 is "none", which
    // is what an assistant that was never given a number carries, and the VALUE gates nothing about the sweep
    // maths: the three sweep fields drawn below are the one interval control (reader row 1111, ONE CLOCK ON SCREEN).
    // The heartbeat's own question is "is this assistant woken unconditionally?" - it is not the interval.
    const wake = Number(rec?.wakeEveryMinutes) || 0;
    // THE ROLE THIS ASSISTANT RUNS. The list is the server's own library (`state.assistant.roles`) and the current
    // value is the RECORD's `roleId` — not a page copy, so two tabs cannot disagree about the job. This is the one
    // control that changes a role; the Role tab's picker only chooses which role's charter it shows, read-only. A
    // library with no rows still shows the role the record names rather than an empty box.
    const roles = Array.isArray(a.roles) ? a.roles : [];
    const roleNow = String(rec?.roleId || "");
    const roleNameNow = String(rec?.roleName || "");
    const roleOptions = roles.length
      ? roles.map((r) => `<option value="${esc(r.id)}"${r.id === roleNow ? " selected" : ""}>${esc(r.name)}</option>`).join("")
      : `<option value="${esc(roleNow)}">${esc(roleNameNow || "(no role)")}</option>`;
    // The line under the row: the save's "press Restart" sentence or the restart's own account of what it rebuilt.
    // Kept on the pane's own element (not in a page map) so a repaint of the markup keeps it, a panel reload drops it
    // with the server-side send records it describes, and the function sliced by test/assistant-thresholds.js needs no
    // outer helper it cannot see.
    const roleRestartNote = String((host.dataset && host.dataset.roleRestartNote) || "");
    // The rename row's own answer — "Saved…" or "that is already its name" — kept the same way: on the pane's element,
    // so it survives this function's repaint and dies with a page reload that no longer needs it.
    const nameNote = String((host.dataset && host.dataset.nameNote) || "");
    host.innerHTML = `
      <div class="as-group" id="as-rename-${esc(n)}">
        <h4>Its name</h4>
        <div class="as-help">What this assistant is called on its tab and in this float's header. The <b>id</b> does not
        change: it stays <code>${esc(id)}</code>, so a rename moves nothing — not its queue, not its thread, not its
        charter and not its state directory. Duplicate names are fine; the id is what tells two apart.</div>
        <div class="as-line">
          <label>name <input type="text" id="as-name-text-${esc(n)}" data-as-namefor="${esc(id)}" spellcheck="false"
            maxlength="40" value="${esc(rec?.name || "")}" placeholder="${esc(`Assistant #${n}`)}"
            title="up to 40 characters — trimmed, and refused if it is only spaces"></label>
          <button type="button" class="primary" data-as-namesave="${esc(id)}" title="save this name on ${esc(rec?.name || "this assistant")}'s record — the tab and the float's header repaint at once">Save name</button>
          <button type="button" data-as-namecancel="${esc(id)}" title="put the stored name back in the box and leave the record alone">Cancel</button>
        </div>
        <div class="as-line">
          <span class="as-hint" data-as-namestatus="${esc(id)}">${esc(nameNote)}</span>
          <span class="as-err" id="as-name-err-${esc(n)}"></span>
        </div>
      </div>
      ${heldBanner(agg, owned)}
      <div class="as-group">
        <h4>${first ? "How it behaves" : `${esc(rec?.name || "Assistant")}'s settings — its own, not Assistant #1's`}</h4>
        ${first
          ? `<div class="as-help">What THIS assistant's own turns do: what it may send without a click, whether it may
        start a worker, the model it runs on and the directory it runs in. Nothing here changes another assistant.</div>`
          : `<div class="as-help">Every knob here is read by THIS assistant's own turns, from its own file
        <code>${esc(String(rec?.profile?.path || `assistants/${id}/settings.json`))}</code>. Changing one never
        changes Assistant #1's settings, and changing #1's never changes these.</div>`}
        <div class="as-line">
          <label${knobs.has("autonomy") ? ' class="as-held-label"' : ""}>autonomy <select data-as-set="autonomy"${first ? "" : ` data-as-for="${esc(id)}"`}${dis("autonomy")}>${autonomy.map((v) => `<option value="${v}"${s.autonomy === v ? " selected" : ""}>${esc(autonomyLabel[v] || v)}</option>`).join("")}</select></label>
        </div>
        <div class="as-line"><label${knobs.has("spawn") ? ' class="as-held-label"' : ""}>create worktrees <select data-as-set="spawn"${first ? "" : ` data-as-for="${esc(id)}"`}${dis("spawn")} title="whether THIS assistant may cut a worktree and start a worker — ask keeps a one-click card between it and git">${(a.spawnModes || ["off", "ask", "auto"]).map((v) => `<option value="${v}"${s.spawn === v ? " selected" : ""}>${v === "off" ? "off — it may not start workers" : v === "ask" ? "ask me first" : "start immediately"}</option>`).join("")}</select></label></div>
        <div class="as-line"><label${knobs.has("model") ? ' class="as-held-label"' : ""}>model <select data-as-set="model"${first ? "" : ` data-as-for="${esc(id)}"`}${dis("model")} title="the model THIS assistant's turns run on — pick something small and fast; the board digest is the whole input">${modelOptionsHtml(s.model || "")}</select></label></div>
        <div class="as-line"><label${knobs.has("cwd") ? ' class="as-held-label"' : ""} title="the assistant does no work here — the gateway just refuses a run without an existing cwd. It is created if missing; leave empty for a folder beside the job store.">working dir <input type="text" spellcheck="false" data-as-set="cwd"${first ? "" : ` data-as-for="${esc(id)}"`} value="${esc(s.cwd || "")}" placeholder="default: beside the job store"${dis("cwd")}></label></div>
        <div class="as-help">Draft-only is the default: a reply reaches a worker only when you press Send on it. Auto-safe
        sends a reply the assistant itself wrote with a TO line; auto also sends anything a standing rule drafted.
        Creating a worktree has its own switch — nothing runs until the card is clicked. An approval is never answered
        from here at any setting.</div>
      </div>
      <div class="as-group" data-as-rolepanel="${esc(id)}">
        <h4>The role it runs <span class="as-hint" data-as-rolename>${esc(roleNameNow || "(no role)")}</span></h4>
        <div class="as-help">The role is the job this assistant's turns are told they are doing. Picking one writes
        <code>roleId</code> on this assistant's own record and nothing else: the charter text stays this assistant's
        own copy, which the <b>Role</b> tab edits and saves. This row is the one place a role is changed — the Role
        tab's picker only chooses which role's charter it SHOWS, read-only, and assigns nothing. <b>Restart role</b> is the press that applies it to the next turn: it
        rebuilds THIS assistant's turn context from the role now on the record, so the charter, the board digest and
        the queue digest go in full again under the new role. It does not restart the panel, the gateway, or any other
        assistant's context.</div>
        <div class="as-line">
          <label title="the role THIS assistant's turns run — saving it writes this assistant's record and changes no other assistant">role
            <select data-as-setrole="${esc(id)}" title="the job this assistant's turns are told they are doing — picking saves the choice; Restart role applies it to the next turn">${roleOptions}</select></label>
          <button type="button" data-as-rolerestart="${esc(id)}" title="rebuild this assistant's NEXT turn from the role on its record — the full charter, board and queue again; the panel and the gateway are not restarted">Restart role</button>
          <button type="button" data-as-roleopen="${esc(id)}" title="open the panel-level Role tab on the role this assistant runs, where that role's name, remit, prompt and charter are edited">Open Role tab</button>
          <span class="as-hint" data-as-rolestatus="${esc(id)}">${esc(roleRestartNote)}</span>
        </div>
        <div class="as-err" id="as-rolesave-err-${esc(n)}"></div>
      </div>
      ${hardRestartRowHtml(id, rec, {
        armed: hardRestartArmed.has(id),
        note: String(host.dataset?.hardRestartNote || ""),
        live: Boolean(rec?.live),
      })}
      <div class="as-group">
        <h4>Its wake budget and quiet windows</h4>
        <div class="as-line">
          <label${knobs.has("maxWakesPerHour") ? ' class="as-held-label"' : ""} title="the ceiling on sweep wakes an hour — the conditions the sentry polls for (quiet, loop, leftover, child…). An event (a settle, an exit, a question, an approval, a finished watch) is never refused">sweep wakes / hour <input type="number" min="0" max="60" data-as-set="maxWakesPerHour"${first ? "" : ` data-as-for="${esc(id)}"`} value="${s.maxWakesPerHour}"${dis("maxWakesPerHour")}></label>
          <label${knobs.has("quietSeconds") ? ' class="as-held-label"' : ""} title="a running turn that has produced nothing for this long is quiet — the bar the no-new-output rule fires on">quiet after <input type="number" min="30" max="3600" data-as-set="quietSeconds"${first ? "" : ` data-as-for="${esc(id)}"`} value="${s.quietSeconds}"${dis("quietSeconds")}> s</label>
          <label${knobs.has("childQuietSeconds") ? ' class="as-held-label"' : ""} title="a delegated subagent that writes nothing for this long is worth flagging">child silent <input type="number" min="60" max="3600" data-as-set="childQuietSeconds"${first ? "" : ` data-as-for="${esc(id)}"`} value="${s.childQuietSeconds}"${dis("childQuietSeconds")}> s</label>
        </div>
        <div class="as-help">The budget and the two windows are this assistant's own numbers, saved in the same file as
        its model. The panel runs ONE sentry today and it is Assistant #1's, so it is #1's copies that are read every
        pass; a second assistant's are stored here and become live when a sentry of its own exists.</div>
        <div class="as-help">A long build is silent too, which is why “no new output” only journals by default.</div>
      </div>
      <div class="as-group">
        <h4>Its cadence</h4>
        <div class="as-help">ONE CLOCK: the interval that gates a look at THIS assistant is the sweep's own floor,
        ceiling and backoff - the three values drawn below, read-only here, with their one writer on <b>Settings &gt;
        General</b>'s sweep row, where the settings search finds them. A sweep that starts or handles work comes back
        to the floor, a sweep that finds nothing multiplies the interval by the backoff and stops at the ceiling, and
        a message from you resets the window to the floor without waking anything. An empty field stores nothing, so
        its default reads back (floor 30 minutes, ceiling 180 minutes, backoff 1.00).</div>
        ${sweepCadenceFieldsHtml(id, rec)}
        ${wakeTimesFieldsHtml(id, rec)}
        <div class="as-line">
          <label title="the unconditional heartbeat - it wakes this assistant whether or not anything needs it; 0 is none, and it does NOT set the sweep interval: the sweep floor above is what actually gates a look">heartbeat
            <input type="number" min="0" max="1440" step="1" id="as-cad-${esc(n)}" data-as-cadfor="${esc(id)}" value="${wake}" title="a whole number of minutes, 0 to 1440 - 0 means no heartbeat"></label>
          <button type="button" class="primary" data-as-cadsave="${esc(id)}" title="save this heartbeat on ${esc(rec?.name || "this assistant")}'s settings file - the sentry reads it on its next pass; it changes nothing about the sweep's floor, ceiling or backoff">Save heartbeat</button>
          <span class="as-hint" data-as-cadstatus="${esc(id)}">${wake > 0 ? `an unconditional look every ${wake} minutes, on top of the sweep` : "no heartbeat - the sweep above is the only clock it runs on"}</span>
        </div>
        <div class="as-err" id="as-cad-err-${esc(n)}"></div>
        <div class="as-help">The HEARTBEAT is not the interval: it is the unconditional standing wake this assistant
        gets whether or not anything needs it, and <b>0</b> means none. <b>The sweep floor above is what actually
        gates a look</b> - every row that needs a person is found on the floor/ceiling/backoff interval, with or
        without a heartbeat.</div>
      </div>
      ${gatewayProfileGroupHtml(id)}
      <div class="as-group">
        <h4>Escalate to — the assistants this one would hand a subject to</h4>
        <div class="as-help">An ordered list of this panel's assistants, saved in this assistant's own settings file
        beside its charter. <b>Nothing acts on it yet</b>: a list here changes no wake and hands nothing over — it is
        the place a later branch will read the order from, and this pane says so rather than implying a hand-over that
        never happens.</div>
        <div class="as-line">
          <label>add <select id="as-esc-pick-${esc(n)}" data-as-escpick="${esc(id)}"${escOthers.length ? "" : " disabled"}>${escOthers.length ? escOthers.map((x) => `<option value="${esc(x)}">${esc(nameOf(x))}</option>`).join("") : `<option value="">(no other assistant yet)</option>`}</select></label>
          <button type="button" data-as-escadd="${esc(id)}"${escOthers.length ? "" : " disabled"}>Add</button>
          <span class="as-hint">first on the list is the one it would try first</span>
        </div>
        ${escList.length
          ? escList
              .map(
                (x, i) => `<div class="as-rule-row"><span class="as-rule-name">${i + 1}. ${esc(nameOf(x))} <i>${esc(x)}</i></span>
                <button type="button" data-as-escmove="up" data-as-escid="${esc(x)}" data-as-escown="${esc(id)}"${i === 0 ? " disabled" : ""} title="move earlier">↑</button>
                <button type="button" data-as-escmove="down" data-as-escid="${esc(x)}" data-as-escown="${esc(id)}"${i === escList.length - 1 ? " disabled" : ""} title="move later">↓</button>
                <button type="button" data-as-escdel="${esc(x)}" data-as-escown="${esc(id)}" title="remove from the list">✕</button></div>`,
              )
              .join("")
          : `<div class="as-help">(empty — this assistant hands nothing to another one)</div>`}
        <div class="as-err" id="as-set-err"></div>
      </div>
      <div class="as-help">The pass clock, the command audit and the per-rule escalation table belong to the panel's
      one watchdog — they are in the <b>Watchdog</b> tab. This assistant's default role prompt is in the <b>Role</b> tab
      and the worktrees it owns are in its <b>Worktrees</b> tab. Its thread is
      <code>${esc(rec?.threadId || "")}</code>.</div>
      ${deleteRowHtml(id, rec, { first, armed: deleteArmed.has(id), plan: deleteArmed.get(id) || null, note: String(host.dataset?.deleteNote || "") })}`;
    // The aggressive switch is one control for one mode, and its place is the top of whichever assistant's
    // Settings sub-pane is on screen. Inserted after the pane's markup so a repaint cannot leave a stale copy
    // behind, and painted from the server's state here (a hidden pane's copy is never what the reader sees).
    host.insertBefore(aggressiveBlock(), host.firstElementChild || null);
    paintAggressive();
    // The profile picker's names are read from the live gateway, not from anything in this file: the first paint
    // says "reading" and this call fills the select when the answer lands. It replaces only the options, so a repaint
    // of the group while the reader is in it does not take the box out from under them.
    void paintGatewayRoster(id);
    // The model field is the shared picker (core/model-menu.js), not a native select: a select can only print
    // text, so it can never show a row's price, coding rating or context window — and a popup opened inside this
    // float would be clipped by its overflow instead of painting over it. The select stays in the DOM as the
    // control whose `change` the delegated [data-as-set] handler below answers.
    if (first) {
      ModelMenu.attach(host.querySelector('select[data-as-set="model"]'), {
        models: () => (typeof modelsState === "undefined" ? null : modelsState),
        extra: assistantModelExtra,
      });
    }
  }

  // ---- the queue cards live in public/queue-cards.js, and are handed back here -------------------------
  //
  // The queue sub-tab was cut out of this file into public/queue-cards.js: the row and its head, the lane, hold and
  // question chips, the agents under a task, the pipeline and flow presses, the re-attach press, the window that
  // limits how many rows are drawn, the reader's order and the drag, and the reads and the one write path behind
  // them. That is step 5 of docs/reports/module-map-2026-11-07.html's order of work, and it was a move, not a
  // rewrite: nothing was renamed and no call site changed.
  //
  // This file is an IIFE and the queue reads this file's own helpers (hostFor, sessionById, asPost, setErr and the
  // rest), so the cut is a factory rather than a set of page globals: public/queue-cards.js is a classic script the
  // shell loads before this one, and the helpers are handed in here, once. The names below are the same bindings
  // every call site in this file already read. The press listeners that run at this file's load stay where they
  // were, below, because they must keep the order they had beside this file's other handlers.
  const {
    renderAssistantQueue, loadQueue, queueAct, queueReattach,
    QUEUE_LIVE, qmoveOpen, closeQueueMove, toggleQueueMove,
    queueDropNotes, queueShown, queueWindowOf, QUEUE_MORE,
    queueCardDown, queueCardMove, queueCardUp, queueCardClickGuard, queueDragReset,
    taskOwnerOf, taskIndexRev, ensureTaskIndex, queueOpenTask, taskCardHtml,
    loadQueueCatalogue, fillQueueStages,
    openQueueWaveSuggest, showQueueWaveSuggest, closeQueueWaveSuggest,
  } = window.WMApp.queueCards({
    asPost,
    setErr,
    sessionById,
    assistantIds,
    assistantThreadName,
    isAssistant,
    activeSessionId,
    hostFor,
    paneIdFor,
    typingInside,
    applyAssistant,
  });

  // ---- the worktrees sub-tab: one card per project ------------------------------------------------
  //
  // The board's own table, over the trees THIS assistant owns, grouped into the board's own project cards. It is
  // not a second table: the header and every row come from app.js's own `chartHeaderHtml`/`rowHtml`, so a column
  // the reader hides on the board is hidden here too, the row's actions (⟳, ✕, lock, rename) are the board's
  // actions, and the cells cannot drift from the board's. The owner column is FORCED on here: this tab exists to
  // say "these trees are mine", and a table that dropped the column would say it only in its title.
  //
  // The fold is THIS pane's own record. `wm.expandedProjects` is the board's project fold — written by the board's
  // own toggle and read by its renderer — so sharing it would make one press move both surfaces and neither fold
  // would mean what it says. A record that cannot be read is an empty one, which is the first visit: every card
  // starts collapsed.
  const WT_GROUPS_KEY = "wm.assistantWorktreeGroups";
  let wtGroupsOpen = null;
  function wtGroupSet() {
    if (wtGroupsOpen) return wtGroupsOpen;
    try {
      const raw = JSON.parse(localStorage.getItem(WT_GROUPS_KEY) || "[]");
      wtGroupsOpen = new Set(Array.isArray(raw) ? raw.map(String) : []);
    } catch {
      wtGroupsOpen = new Set();
    }
    return wtGroupsOpen;
  }
  function saveWtGroups() {
    try {
      localStorage.setItem(WT_GROUPS_KEY, JSON.stringify([...wtGroupSet()]));
    } catch {
      /* a browser that refuses the write keeps the fold for this page only */
    }
  }

  // The project a tree belongs to, exactly as the board names it: everything before `/.worktrees/`, reduced to
  // its directory name (a tree at `<repo>/.worktrees/x` belongs to `<repo>`). A tree with no
  // `.worktrees` segment has no parent to read, so it falls back to the row's own project field.
  function treeProjectName(row) {
    const tree = String(row?.path || "").replace(/\\/g, "/");
    const at = tree.toLowerCase().indexOf("/.worktrees/");
    if (at > 0) {
      const leaf = tree.slice(0, at).split("/").filter(Boolean).pop() || "";
      if (leaf) return leaf;
    }
    return String(row?.project || "").trim();
  }

  // How many of a project's trees have an agent ON THEM right now — `live` is a run in progress, `parked` is one
  // waiting on the reader. Read from the job list the float already holds (the freshest answer there is), and from
  // the row's own panel signal when no job is known. A tree with neither adds nothing to either count.
  function groupAgentCounts(rows) {
    let live = 0;
    let parked = 0;
    const jobs = assistantStateHome().jobs instanceof Map ? [...assistantStateHome().jobs.values()] : [];
    for (const row of rows) {
      const want = normPath(row.path).toLowerCase();
      let l = false;
      let p = false;
      for (const j of jobs) {
        const at = normPath(j.ownerPath || j.worktreePath || "").toLowerCase();
        if (!at || at !== want) continue;
        const status = String(j.status || "").toLowerCase();
        if (status === "waiting" || status === "waiting_for_approval") p = true;
        else if (QUEUE_LIVE.has(status)) l = true;
        if (l && p) break;
      }
      if (!l && !p) {
        const running = Number(row.panelAgent?.running ?? row.signals?.panel?.running ?? 0) || 0;
        l = running > 0;
      }
      if (l) live += 1;
      if (p) parked += 1;
    }
    return { live, parked };
  }

  // The row the board draws, plus the board's own opener attribute ON THE ROW: `data-open-row` is what the board's
  // ⧉ badge carries, and here it makes the whole row that press. Nothing else about the markup moves.
  function wtRowHtml(row) {
    const key = keyOf(row.project, row.path);
    const html = rowHtml(row, true);
    return html.startsWith("<tr ") ? html.replace("<tr ", `<tr data-open-row="${esc(key)}" `) : html;
  }

  // One card per project, in the board's own panel shape: `section.project` with its `project-head` (the chevron,
  // the name, the counts) and the table in the body. The `collapsed` class is the board's own rule, so the body is
  // hidden by the same CSS the board's projects use rather than a second fold implementation.
  function wtGroupHtml(name, rows) {
    const open = wtGroupSet().has(name);
    const { live, parked } = groupAgentCounts(rows);
    const trees = `${rows.length} tree${rows.length === 1 ? "" : "s"}`;
    const agents = [live ? `${live} live` : "", parked ? `${parked} parked` : ""].filter(Boolean).join(" · ");
    const line = `${trees}${agents ? ` · ${agents}` : ""}`;
    const title = `${open ? "fold" : "open"} ${name} — ${line} in one table; a click on a tree opens its board row and centres the window on it`;
    return `<section class="project as-wtgroup${open ? "" : " collapsed"}" data-as-wtgroup-card="${esc(name)}">
      <div class="project-head" data-as-wtgroup="${esc(name)}" role="button" tabindex="0" aria-expanded="${open ? "true" : "false"}" title="${esc(title)}">
        <span class="chev">${open ? "\u25be" : "\u25b8"}</span>
        <h2>${esc(name)}</h2>
        <span class="as-wtgroup-count">${esc(line)}</span>
        <span class="spacer"></span>
      </div>
      <div class="wt-scroll as-worktrees-table"><table><thead><tr>${chartHeaderHtml(true)}</tr></thead><tbody>${rows.map(wtRowHtml).join("")}</tbody></table></div>
    </section>`;
  }

  function renderAssistantWorktrees(id = activeSessionId(), force = false) {
    const host = hostFor(id, "worktrees");
    if (!host || !assistantStateHome().assistant) return;
    const rec = sessionById(id);
    const rows = [...assistantStateHome().rows.values()]
      .filter((r) => r && String(r.assistant?.id || "") === String(id))
      .sort((a, b) => String(a.project || "").localeCompare(String(b.project || "")) || String(a.name || "").localeCompare(String(b.name || "")));
    // The project for a tree is read from its path, not from the row's field: a tree cut outside its project's
    // `.worktrees` folder still belongs to the project the board scanned, and the two readings agree for every
    // tree the panel cuts itself. The card order is the project name, so a repaint never reshuffles the pane.
    const groups = new Map();
    for (const row of rows) {
      const name = treeProjectName(row) || "(no project)";
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(row);
    }
    const cards = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
    const table = rows.length
      ? `<div class="as-wtgroups">${cards.map(([name, list]) => wtGroupHtml(name, list)).join("")}</div>`
      : `<div class="as-help">No worktrees are owned by ${esc(rec?.name || "this assistant")} yet. A tree a SPAWN by this assistant cuts is stamped its own; the reader can also set an owner by hand from the board's row.</div>`;
    const locked = rows.filter((r) => r.lock?.locked).length;
    host.innerHTML = `
      <div class="as-group">
        <h4>Its worktrees — ${esc(rec?.name || "this assistant")}'s own</h4>
        <div class="as-help">The board's own table over the rows this assistant owns, one card per project. ${rows.length} tree${rows.length === 1 ? "" : "s"} in ${cards.length} project${cards.length === 1 ? "" : "s"}${locked ? ` · ${locked} locked` : ""}. Every action is the board's own: ⟳ reconciles the row, ✕ removes the tree, the padlocks lock it — and a click on a tree opens its board row and centres the window on it. A SPAWN Assistant #2 wrote stamps the tree it cut as #2's; a tree the reader cut stays Assistant #1's.</div>
        ${table}
      </div>`;
  }

  // A group header is a fold, not a navigation: the card's own class carries the state (the board's `collapsed`
  // rule), and the record is written so the next render — and the next page load — agrees with what is on screen.
  function toggleWtGroup(name) {
    const open = wtGroupSet();
    if (open.has(name)) open.delete(name);
    else open.add(name);
    saveWtGroups();
    const view = assistantStateHome().assistantView;
    if (view && view.subTab === "worktrees" && isAssistant(view.assistant)) renderAssistantWorktrees(view.assistant, true);
  }

  // A tree press from this pane is the BOARD's press: unfold its project, open the row through the same
  // `openAgentsBlock` the row's ⧉ badge uses (which is what paints the agents block), and then — AFTER that
  // repaint, never before it — centre the window on the row. `keyOf` is the board's own key and the row carries it
  // as `data-open-row`. A row that carries a thread opens that agent too. The float is left exactly as it is: it
  // may cover part of the board, but closing it would take the reader's pane away under the click they just made.
  function openTreeOnBoard(key) {
    const page = assistantStateHome();
    const row = [...page.rows.values()].find((r) => keyOf(r.project, r.path) === key);
    if (!row) return false;
    const project = page.projects.get(row.project);
    const root = project ? rootOf(project) : "";
    if (root && page.collapsedRoots.has(root)) toggleRoot(root);
    if (!page.expandedProjects.has(row.project)) toggleProject(row.project);
    // A chart holds its rows past the top N back, so a tree the reader picked here can be one the board is not
    // drawing. That is the board's own "show the rest" press, not a second way to open a project: without it the
    // row exists in state and nowhere on screen, and the press would land on nothing.
    if (rowTopHidden(row)) toggleShowOld(row.project);
    if (!page.expanded.has(key)) openAgentsBlock(key);
    if (row.thread) openAgentThread(row.thread);
    const land = () => {
      const tr = document.querySelector(`#projects tr.row[data-key="${CSS.escape(key)}"]`);
      if (!tr) return;
      programmaticScroll();
      tr.scrollIntoView({ block: "center", behavior: "auto" });
      refreshAnchorBaseline();
    };
    requestAnimationFrame(land);
    setTimeout(land, 120);
    setTimeout(land, 400);
    return true;
  }

  // ---- end the worktrees sub-tab -------------------------------------------------------------------

  // ---- the task-pipeline window lives in public/assistant/task-pipeline-window.js ------------------
  //
  // The task pipeline window was cut out of this file into public/assistant/task-pipeline-window.js: the dialog a
  // queue row's pipeline chip opens, the form that assigns a pipeline or moves a task to another stage, the clock
  // that advances the time in stage, and the keys and the presses behind all three. Cut 1 of the cuts
  // docs/reports/assistant-js-seams-2026-12-24.html ranks, and a move rather than a rewrite: the block left this
  // file line for line, nothing was renamed and no call site below was touched - the report beside the cut carries
  // the byte comparison and the two hashes of the span that left.
  //
  // This file is an IIFE and the dialog reads this file's own helpers, so the cut is a factory rather than a set of
  // page globals - the same contract public/assistant/watches.js and public/queue-cards.js use.
  // public/assistant/task-pipeline-window.js is a classic script the shell loads immediately before this one, and
  // it is handed its five dependencies here, once. All five resolve at this line: as$ and queueAct are consts
  // declared above it, and openInitiativeCard and openInitiativesTab are hoisted function declarations.
  //
  // The two load-time statements that name the band STAY, below, where they always ran: the door Settings > Bundles
  // presses, and the boot's own `pipeWindowWire();`. The order of this page's listener registrations is part of
  // what the page does, so neither one moved.
  const { openTaskPipelineWindow, pipeWindowWire } = window.WMApp.taskPipelineWindow({
    as$,
    queueAct,
    openInitiativeCard,
    openInitiativesTab,
    openQueueWaveSuggest,
  });

  // ---- talking to the server -------------------------------------------------------------------

  async function asPost(route, body = {}, { timeoutMs } = {}) {
    // A spawn includes `git worktree add`, which is slower than any other call here; the default 20 s would
    // read as a failure while the tree was still being cut.
    const r = await apiFetch(
      route,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      timeoutMs ? { timeoutMs } : {},
    );
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    if (d.assistant) applyAssistant(d.assistant);
    if (d.job) updateJob(d.job, { scroll: true });
    return d;
  }

  // The charter's save is a PUT: it replaces the whole file rather than patching a field, and the route
  // answers 413 when the body is over the cap and 409 when someone else wrote the file since it was loaded.
  async function asPut(route, body = {}) {
    const r = await apiFetch(route, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    if (d.assistant) applyAssistant(d.assistant);
    return d;
  }

  function setErr(sel, message) {
    const el = as$(sel) || document.querySelector(sel);
    if (el) el.textContent = message || "";
  }

  async function say(text, button = null, assistantId = FIRST_ASSISTANT) {
    const t = String(text || "").trim();
    if (!t) return;
    if (button) button.disabled = true;
    try {
      await asPost("/api/assistant/say", { text: t, assistantId });
      // The intro box is gone once the card exists; clear it in case a repaint has not landed yet.
      const box = as$(firstBoxId(assistantId));
      if (box) writeBox(box, "");
      // Sending from the intro lands on the thread it just started: that session's Chat, whichever list was open.
      setView({ assistant: assistantId, subTab: SUBTABS[0] });
    } catch (e) {
      showBanner(`assistant: ${e.message}`);
    } finally {
      if (button) button.disabled = false;
    }
  }

  // ---- wiring ---------------------------------------------------------------------------------

  as$("btn-assistant")?.addEventListener("click", () => toggleAssistant());
  // ONE delegated listener for every task id in every assistant's transcript. The anchors are built while the console
  // renders (public/core/console-markdown.js), so nothing here has to find or rewrite them: this only recognises the
  // one that was pressed. It sits on the float rather than on each chat host because those hosts are rebuilt, and a
  // listener per card would be one more to place on every repaint.
  as$("assistant")?.addEventListener("click", (e) => {
    const link = e.target?.closest?.("a[data-as-task]");
    if (!link) return;
    e.preventDefault();
    void openTaskRef(link.dataset.asTaskOwn, link.dataset.asTask);
  });
  // The profile picker is read AT USE TIME. A gateway restart can change `served_profiles` while the pane is up, so
  // the field's own press asks again past the short memo the repaints share. It refreshes the MEMO only - the popup is
  // opening at this instant, and rewriting a select's <option> list under an open popup closes it - so the names the
  // reader sees on this press are the ones the pane drew, and the next paint (there is one on nearly every board
  // frame) draws the fresh set.
  as$("assistant")?.addEventListener("mousedown", (e) => {
    if (!e.target?.closest?.("[data-as-gwpick]")) return;
    void loadGatewayServed({ fresh: true });
  });
  // A choice the reader has made but not saved is the FIELD's own until Save profile is pressed: the pane is rebuilt
  // on nearly every board frame, and without this the box would snap back to the saved name while the reader was
  // deciding. Changing the field also drops the previous Test's sentence - it described a different name.
  as$("assistant")?.addEventListener("change", (e) => {
    const pick = e.target?.closest?.("[data-as-gwpick]");
    if (!pick) return;
    const own = pick.dataset.asGwpick;
    const value = String(pick.value ?? "");
    gatewayField.set(own, { pick: value === "default" ? "" : value, note: "", ok: undefined });
    const line = as$(`as-gwstatus-${String(own).replace(/^assistant-/, "")}`);
    if (line) {
      line.className = "as-hint";
      line.textContent = "";
    }
  });
  // The task index landed (public/queue-cards.js dispatches this when an answer placed something new). The anchors are
  // built at render time, so the cards already on screen are asked to draw again; nothing is rewritten in place.
  document.addEventListener("wtgui:task-index", () => {
    for (const rec of sessionRecords()) if (hostFor(rec.id, "chat")) renderAssistantChat(rec.id);
  });
  // The strip is the board's own copy of the spawn cards, so it lives outside the float and gets its own
  // listener. Its Start is the card's own POST; "Open card" only moves the float, and starts nothing.
  as$("spawn-strip")?.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.spawnStart) {
      startSpawnCard(b.dataset.spawnStart, b);
      return;
    }
    if (b.dataset.spawnReview) {
      openAlertsAt(b.dataset.spawnReview);
      return;
    }
    if (b.id === "btn-spawn-review") openAlertsAt();
  });
  // The aggressive switch is created by aggressiveBlock() and moved into the Settings sub-pane that is on screen;
  // its listener travels with that one element. Alt+Shift+A still throws it from anywhere (see the keys section).
  as$("btn-as-close")?.addEventListener("click", () => toggleAssistant(false));
  as$("as-tabs")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-as-tab]");
    if (!b) return;
    const id = b.dataset.asTab;
    // A session tab keeps the sub-tab the reader left on it: Chat and Settings are the same assistant, and stepping
    // out to Alerts and back must not move them.
    if (isAssistant(id) && assistantStateHome().assistantView.subTab === "chat") chatPinned = true;
    setView({ assistant: id });
  });

  // The session's own row. Chat is a jump to the newest turn: the reader stepped out to look at a rule, and coming
  // back to a scroll position that is no longer where the conversation is helps nobody.
  as$("as-subtabs")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-as-subtab]");
    if (!b) return;
    if (b.dataset.asSubtab === "chat") chatPinned = true;
    setView({ subTab: b.dataset.asSubtab });
  });

  // A ➡️ picker closes on the reader's own gestures: Esc, or a press anywhere outside it. Both are capture-phase and
  // registered before the press that opens one, so a press on another row's ➡️ shuts this list first and the button's
  // own handler then opens that one. Esc stops here while a picker is up: dismissing a list must not also close the rail
  // it lives in, which the keys handler below would do because a picker press leaves the caret inside the rail.
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!qmoveOpen.size) return;
      if (e.target && e.target.closest && e.target.closest(".as-qmove-wrap")) return;
      closeQueueMove();
    },
    true,
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !qmoveOpen.size) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      closeQueueMove();
    },
    true,
  );
  // A sub-row is a div with role=button, because a <button> may not hold the COMPLETE pill (that one is a button too).
  // Enter and Space are what the role promises, so they are honoured here or the role is a lie.
  as$("assistant")?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
    const target = e.target && e.target.closest ? e.target.closest('.as-task-agent[role="button"]') : null;
    if (!target || (e.target.closest && e.target.closest("button"))) return;
    e.preventDefault();
    openAgentTurn(target.dataset.asQopen);
  });

  // ---- the worktrees pane: the project cards and their rows ---------------------------------------
  // Delegated on the float, not bound per row: the pane is rebuilt on every snapshot, and a listener on a row that
  // was replaced is a press that does nothing. A card's head is its fold (the same `role=button` contract the queue's
  // sub-rows honour); a tree row is the board's own opener, so a press on it does exactly what the board's ⧉ badge
  // does — the row's own controls keep their presses.
  as$("assistant")?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
    const head = e.target && e.target.closest ? e.target.closest("[data-as-wtgroup]") : null;
    if (!head) return;
    e.preventDefault();
    toggleWtGroup(head.dataset.asWtgroup);
  });
  as$("assistant")?.addEventListener("click", (e) => {
    const head = e.target.closest("[data-as-wtgroup]");
    if (head) {
      e.preventDefault();
      e.stopPropagation();
      toggleWtGroup(head.dataset.asWtgroup);
      return;
    }
    const tr = e.target.closest(".as-wtgroup tr[data-open-row]");
    if (!tr) return;
    // Every control on the row (⟳, ✕, the padlocks, the rename, the PR link) keeps its own press; the ⧉ badge is
    // itself a `data-open-row` button, so it is the one exception and opens the tree like the row around it.
    const control = e.target.closest("button, a, input, select, textarea, label, summary");
    if (control && !control.matches("[data-open-row]")) return;
    e.preventDefault();
    e.stopPropagation();
    openTreeOnBoard(tr.dataset.openRow);
  });

  as$("assistant")?.addEventListener("click", async (e) => {
    // The stopped chip's press comes FIRST: the chip sits INSIDE the sub-row that carries `data-as-qopen`, so the
    // opener lookup below would answer the row and open a card the reader did not ask to open. `stopPropagation` keeps
    // the press from reaching the float's other handlers; the chip's own listener is this one, so the row's opener
    // never sees it.
    const reattachChip = e.target.closest("[data-as-qreattach]");
    if (reattachChip) {
      e.preventDefault();
      e.stopPropagation();
      await queueReattach(reattachChip.dataset.asQown, reattachChip.dataset.asQid, reattachChip);
      return;
    }
    // A queue row is a console row, so its whole body opens something — and the sub-rows are divs, not buttons, which
    // is why this is asked BEFORE the button lookup below. A sub-row opens THAT agent (its own thread); anywhere else
    // on the task's body opens the agent carrying it now. Controls keep their own presses: the check excludes every
    // button, the picker's own menu, the add form's fields and the labels around them.
    const opener = e.target.closest("[data-as-qopen]");
    // ...and the row's fold keeps its own press (queue row 1002): the disclosure now rides the meta line, which is
    // INSIDE the body this opener answers for, so a summary press must toggle the fold rather than open the console.
    // The task-row branch below already excludes `summary, .as-task-more` for the same reason.
    if (opener && !e.target.closest("summary, .as-task-more")) {
      e.preventDefault();
      openAgentTurn(opener.dataset.asQopen);
      return;
    }
    const taskRow = e.target.closest(".as-task:not(.is-compact)");
    if (taskRow && !e.target.closest("button, a, input, select, textarea, label, .as-qmove-pop, summary, .as-task-more")) {
      const thread = String(taskRow.dataset.asQthread || "");
      if (thread) {
        e.preventDefault();
        openAgentTurn(thread);
      }
      return;
    }
    const t = e.target.closest("button");
    if (!t) return;
    // Tabs are buttons too and are handled above, in their own rows; ignore a second pass here.
    if (t.dataset.asTab || t.dataset.asSubtab) return;

    // The reminder list's own presses: add, complete or reopen one, delete one. Each answer is the WHOLE list, so
    // the pane repaints from one truth rather than splicing a row in locally and drifting from the file.
    if (t.id === "btn-as-bridge-reminder-add") {
      const text = String(document.querySelector("#as-bridge-reminder-text")?.value || "").trim();
      const due = String(document.querySelector("#as-bridge-reminder-due")?.value || "").trim();
      if (!text) {
        setErr("as-bridge-reminder-err", "a reminder needs some text");
        return;
      }
      t.disabled = true;
      try {
        const d = await asPost("/api/matrix/reminders", due ? { text, due } : { text });
        bridgeData = { ...bridgeData, reminders: d };
        setErr("as-bridge-reminder-err", "");
        renderBridge(true);
      } catch (err) {
        setErr("as-bridge-reminder-err", String((err && err.message) || err));
        t.disabled = false;
      }
      return;
    }
    if (t.dataset.asBridgeReminder) {
      const id = t.dataset.asBridgeReminder;
      const act = t.dataset.asBridgeAct;
      if (!id || !act) return;
      t.disabled = true;
      try {
        const d = await asPost("/api/matrix/reminders", act === "remove" ? { id, remove: true } : { id, done: act === "done" });
        bridgeData = { ...bridgeData, reminders: d };
        setErr("as-bridge-reminder-err", "");
        renderBridge(true);
      } catch (err) {
        setErr("as-bridge-reminder-err", String((err && err.message) || err));
        if (t.isConnected) t.disabled = false;
      }
      return;
    }

    // The Bridge tab's three policy presses. Refresh re-reads everything and keeps a policy draft; Reload is the one
    // press that drops a draft and reads the file again; Save sends the box with the mtime the page read.
    if (t.id === "btn-as-bridge-refresh") {
      t.disabled = true;
      try {
        await refreshBridge();
      } finally {
        t.disabled = false;
      }
      return;
    }
    if (t.id === "btn-as-bridge-policy-reload") {
      bridgeDraft = null;
      bridgeSavedNote = "";
      await loadBridge(true);
      renderBridge(true);
      return;
    }
    if (t.id === "btn-as-bridge-policy-save") {
      await saveBridgePolicy(t);
      return;
    }

    // The Alerts pane's scope: this assistant's own list, or the whole board. The choice belongs to the PANE the chip
    // sits in (`data-as-alertfor`), so widening #2's list to All leaves #1's exactly as it was; the sub-tab's count and
    // the header badges follow the SELECTED assistant, which renderAssistant() repaints. The board's spawn strip is
    // every assistant's and never narrows, so it is not repainted here at all.
    if (t.dataset.asAlertwho) {
      const forId = isAssistant(t.dataset.asAlertfor) ? t.dataset.asAlertfor : selectedSessionId();
      if (t.dataset.asAlertwho === "all") alertAll.add(forId);
      else alertAll.delete(forId);
      if (forId === selectedSessionId()) {
        renderAssistant();
        paintAssistantButton();
      }
      renderAssistantAlerts(true, forId);
      return;
    }

    // The message board's own controls: whose messages, which direction, and an entry's expander. None is a
    // round trip — the board is already on the page — so all three are a repaint of this pane alone.
    if (t.dataset.asMsgwho) {
      const forId = isAssistant(t.dataset.asMsgfor) ? t.dataset.asMsgfor : selectedSessionId();
      if (t.dataset.asMsgwho === "all") msgAll.add(forId);
      else msgAll.delete(forId);
      renderAssistantMessages(forId);
      return;
    }
    if (t.dataset.asMsgdir) {
      msgDir = t.dataset.asMsgdir;
      renderAssistantMessages();
      return;
    }
    if (t.dataset.asMsgMore) {
      const id = t.dataset.asMsgMore;
      if (msgOpen.has(id)) msgOpen.delete(id);
      else msgOpen.add(id);
      renderAssistantMessages();
      return;
    }

    if (t.dataset.asOpen) {
      openAgentThread(t.dataset.asOpen);
      return;
    }

    // The queue row's ➡️: one picker at a time, remembered in `qmoveOpen` so the next repaint of the pane keeps it open
    // and pressing it again closes it.
    if (t.dataset.asQmoveOpen) {
      toggleQueueMove(t.dataset.asQmoveOpen);
      return;
    }

    // THE PARKED CARD'S THREE PRESSES (queue row 1791). The button names the card's OWN answer, so the press posts
    // the queue write the card filed with it (`public/assistant/parked-offer.js` maps nothing itself). The card's
    // answer sentence is written into the card's own text, and the repaint below reads the assistant state the route
    // answered with, so the pane shows the queue's own state rather than a guess at it. A refusal lands in the card's
    // error slot and the card keeps its text: the reader can press again.
    if (t.dataset.asParkedact) {
      const id = String(t.dataset.id || "");
      const card = (assistantStateHome().assistant?.alerts || []).find((x) => x.id === id);
      if (!card) return;
      t.disabled = true;
      try {
        await pressParkedOffer(card, t.dataset.asParkedact);
        renderAssistantAlerts(true);
        renderAssistant();
      } catch (err) {
        const slot = document.querySelector(`[data-as-err="${CSS.escape(id)}"]`);
        if (slot) slot.textContent = err.message;
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.dataset.asAction) {
      t.disabled = true;
      try {
        await asPost("/api/assistant/alert", { id: t.dataset.id, action: t.dataset.asAction });
        renderAssistantAlerts(true);
        // "Ask" hands the question to the thread: land on the session's Chat so the reply box is what they see.
        if (t.dataset.asAction === "ask") setView({ assistant: FIRST_ASSISTANT, subTab: SUBTABS[0] }, { render: false });
        renderAssistant();
      } catch (err) {
        const slot = document.querySelector(`[data-as-err="${CSS.escape(t.dataset.id || "")}"]`);
        if (slot) slot.textContent = err.message;
      } finally {
        t.disabled = false;
      }
      return;
    }

    // The card's Start, and the strip's, are one function: the same POST, the same 150 s budget (a worktree
    // cut is slower than apiFetch's 20 s default), the same error landing where the reader is looking.
    if (t.dataset.asSpawn) {
      startSpawnCard(t.dataset.asSpawn, t);
      return;
    }

    // A parked question: the answer settles the prompt the run is holding, so it unblocks the agent instead
    // of stacking a reply behind it. A typed answer wins over ticks, exactly like the card's own box.
    if (t.dataset.asQchoice || t.dataset.asQsend) {
      const id = t.dataset.asQchoice || t.dataset.asQsend;
      const box = document.querySelector(`[data-as-qtext="${CSS.escape(id)}"]`);
      const typed = String(box?.value || "").trim();
      let answer = t.dataset.asQchoice ? t.dataset.choice : typed;
      if (!answer) {
        const picks = parkedPicks.get(id);
        const alert = (assistantStateHome().assistant?.alerts || []).find((x) => x.id === id);
        if (picks?.size && alert) {
          answer = [...picks]
            .sort((a, b) => a - b)
            .map((i) => (alert.choices || [])[i])
            .filter(Boolean);
        }
      }
      if (!answer || (Array.isArray(answer) && !answer.length)) return;
      t.disabled = true;
      try {
        const d = await asPost("/api/assistant/answer-question", { id, answer });
        parkedPicks.delete(id);
        if (d.assistant) applyAssistant(d.assistant);
        else renderAssistantAlerts(true);
        renderAssistant();
      } catch (err) {
        const slot = document.querySelector(`[data-as-err="${CSS.escape(id)}"]`);
        if (slot) slot.textContent = err.message;
      } finally {
        t.disabled = false;
      }
      return;
    }

    // An alert's "Send reply" is the ONLY send that carries a thread: it answers a parked question on that
    // thread. The intro box's Send starts a NEW turn on the assistant's own thread and carries no thread, so this
    // branch must not claim it — it did, found no `[data-as-draft]` box for the assistant's id, read empty text and
    // returned, so the intro branch below was unreachable and the press did nothing at all (no request, no error).
    if (t.dataset.asSend && t.dataset.thread) {
      const id = t.dataset.asSend;
      const box = document.querySelector(`[data-as-draft="${CSS.escape(id)}"]`);
      const text = String(box?.value || "").trim();
      if (!text) return;
      t.disabled = true;
      try {
        await asPost("/api/assistant/answer", { thread: t.dataset.thread, text, alertId: id });
        renderAssistantAlerts(true);
        renderAssistant();
      } catch (err) {
        const slot = document.querySelector(`[data-as-err="${CSS.escape(id)}"]`);
        if (slot) slot.textContent = err.message;
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.dataset.asUnwatch) {
      t.disabled = true;
      try {
        await asPost("/api/assistant/watch/remove", { id: t.dataset.asUnwatch });
        renderAssistantWatches(true);
      } catch (err) {
        setErr("as-w-err", err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.dataset.asUnrule) {
      // A rule is one assistant's own: the row carries the assistant whose pane drew it, so #2's ✕ removes #2's rule
      // and repaints #2's Notes pane. #1 keeps the ids and the route call every harness already drives.
      const forId = t.dataset.asRulefor || "";
      t.disabled = true;
      try {
        await asPost("/api/assistant/rule/remove", { id: t.dataset.asUnrule, ...(forId ? { assistantId: forId } : {}) });
        renderAssistantPad(true, forId || selectedSessionId());
      } catch (err) {
        setErr(forId ? padId("as-pad-err", forId) : padId("as-pad-err", selectedSessionId()), err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.dataset.asPadgrant) {
      // The reader's one press for the consolidation grant. The checkbox is already toggled by the browser, so
      // `checked` is the answer being saved; the repaint takes the state the server sends, not the box's guess.
      const who = isAssistant(t.dataset.asPadgrant) ? t.dataset.asPadgrant : selectedSessionId();
      const granted = t.checked === true;
      t.disabled = true;
      try {
        await asPost("/api/assistant/consolidate/grant", { assistantId: who, granted });
        renderAssistantPad(true, who);
      } catch (err) {
        setErr(padId("as-pad-err", who), err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    // THE HEARTBEAT. One number on the assistant's own settings file, saved through the profile route the
    // escalation list uses: 0 is no heartbeat, and the sentry reads the stored value on its next pass. It is NOT
    // the interval - the sweep fields above are - so this save changes nothing about the sweep's floor, ceiling
    // or backoff. The box is refused by name rather than silently clamped, and the server's `pickWakeEvery` is
    // the second gate.
    if (t.dataset.asCadsave) {
      const own = t.dataset.asCadsave;
      const n = String(own).replace(/^assistant-/, "");
      const box = as$(`as-cad-${n}`);
      const raw = String(box?.value ?? "").trim();
      const minutes = raw === "" ? 0 : Number(raw);
      if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440 || Math.round(minutes) !== minutes) {
        setErr(`as-cad-err-${n}`, "the cadence is a whole number of minutes, 0 to 1440");
        return;
      }
      t.disabled = true;
      try {
        await asPost("/api/assistant/profile", { assistantId: own, wakeEveryMinutes: minutes });
        renderAssistantSettings(own, true);
      } catch (err) {
        setErr(`as-cad-err-${n}`, err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    // THE DAILY CLOCK (reader row 1112). Add appends the box's time, Remove takes one out; both post the WHOLE
    // list through the same profile route the heartbeat beside them uses, because the list is one field. The
    // server refuses a bad time or a seventh entry BY NAME (lib/assistant/wake-times.js) and that sentence is
    // drawn in this row's own error line, never clamped and never silently repaired.
    if (t.dataset.asWaketimeadd) {
      const own = t.dataset.asWaketimeadd;
      const n = String(own).replace(/^assistant-/, "");
      const box = as$(`as-waketime-${n}`);
      const time = String(box?.value ?? "").trim();
      if (!time) {
        setErr(`as-waketime-err-${n}`, "pick a time first");
        return;
      }
      const rec = sessionById(own);
      const list = Array.isArray(rec?.wakeTimes) ? rec.wakeTimes.slice() : [];
      if (!list.includes(time)) list.push(time);
      list.sort();
      t.disabled = true;
      try {
        await asPost("/api/assistant/profile", { assistantId: own, wakeTimes: list });
        renderAssistantSettings(own, true);
      } catch (err) {
        setErr(`as-waketime-err-${n}`, err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.dataset.asWaketimerm) {
      const own = t.dataset.asWaketimerm;
      const take = String(t.dataset.asWaketake || "");
      const n = String(own).replace(/^assistant-/, "");
      const rec = sessionById(own);
      const list = (Array.isArray(rec?.wakeTimes) ? rec.wakeTimes : []).filter((x) => x !== take);
      t.disabled = true;
      try {
        await asPost("/api/assistant/profile", { assistantId: own, wakeTimes: list });
        renderAssistantSettings(own, true);
      } catch (err) {
        setErr(`as-waketime-err-${n}`, err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    // THE GATEWAY PROFILE. One name on this assistant's own settings file, saved through the same profile route the
    // cadence and the escalation list use. `default` is stored as "" - the listener's own profile - so the file and
    // the resolver spell it one way. A name the field still carries but the gateway stopped serving is saved as it
    // stands: the resolver refuses it by name at the next run, which is the rule, and silently writing `default`
    // would be the fallback the rule forbids.
    if (t.dataset.asGwsave) {
      const own = t.dataset.asGwsave;
      const n = String(own).replace(/^assistant-/, "");
      const pick = as$(`as-gw-${n}`);
      const raw = String(pick?.value ?? "");
      const name = raw === "default" ? "" : raw;
      t.disabled = true;
      try {
        await asPost("/api/assistant/profile", { assistantId: own, gatewayProfile: name });
        // The saved value IS the field now, and the last Test's sentence described the door the field held a moment
        // ago - it is dropped rather than left under a name it was not about.
        gatewayField.delete(own);
        renderAssistantSettings(own, true);
      } catch (err) {
        setErr(`as-gw-err-${n}`, err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    // THE TEST. It asks about the name IN THE FIELD, not the saved one: a reader deciding between two profiles must
    // be able to find out what one answers before writing it. The sentence is the server's own (`summary`), built
    // from the statuses the gateway actually gave, so a 401 reaches the pane as the refusal it is and never as a
    // tick. Nothing is saved by a Test and no run is started by it.
    if (t.dataset.asGwtest) {
      const own = t.dataset.asGwtest;
      const n = String(own).replace(/^assistant-/, "");
      const pick = as$(`as-gw-${n}`);
      const line = as$(`as-gwstatus-${n}`);
      const name = String(pick?.value ?? "");
      t.disabled = true;
      if (line) {
        line.className = "as-hint";
        line.textContent = `testing ${name || "default"} ...`;
      }
      try {
        const d = await asPost("/api/assistant/gateway-test", { assistantId: own, profile: name });
        const ok = Boolean(d.ok);
        const said = String(d.summary || (ok ? "the profile answered" : "the profile did not answer"));
        gatewayField.set(own, { ...(gatewayField.get(own) || {}), pick: name, note: said, ok });
        if (line) {
          line.className = ok ? "as-hint is-ok" : "as-hint is-bad";
          line.textContent = said;
        }
      } catch (err) {
        setErr(`as-gw-err-${n}`, err.message);
        if (line) line.textContent = "";
      } finally {
        t.disabled = false;
      }
      return;
    }

    // The escalation list: add, remove, and move one place. One POST of the whole ordered list — the file holds an
    // ORDER, so a move is a list rather than a field. Nothing reads it yet, and the pane says so.
    if (t.dataset.asEscadd || t.dataset.asEscdel || t.dataset.asEscmove) {
      const own = t.dataset.asEscown || t.dataset.asEscadd || FIRST_ASSISTANT;
      const cur = [...((assistantStateHome().assistant?.escalateTo || {})[own] || [])];
      if (t.dataset.asEscadd) {
        const pick = as$(`as-esc-pick-${String(own).replace(/^assistant-/, "")}`);
        const id = String(pick?.value || "").trim();
        if (!id || cur.includes(id)) return;
        cur.push(id);
      } else if (t.dataset.asEscdel) {
        const i = cur.indexOf(t.dataset.asEscdel);
        if (i < 0) return;
        cur.splice(i, 1);
      } else {
        const i = cur.indexOf(t.dataset.asEscid);
        const j = t.dataset.asEscmove === "up" ? i - 1 : i + 1;
        if (i < 0 || j < 0 || j >= cur.length) return;
        [cur[i], cur[j]] = [cur[j], cur[i]];
      }
      t.disabled = true;
      try {
        await asPost("/api/assistant/profile", { assistantId: own, escalateTo: cur });
        renderAssistantSettings(own, true);
      } catch (err) {
        setErr("as-set-err", err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.dataset.asSend) {
      // readBox: a chip pasted into the intro box is the text it swallowed. The button carries WHICH assistant —
      // #1 keeps its own id, a second one has its own box and its own thread.
      const id = t.dataset.asSend;
      await say(readBox(as$(firstBoxId(id))), t, id);
      return;
    }

    if (t.id === "btn-as-watch") {
      const thread = as$("as-w-thread")?.value;
      const title = String(as$("as-w-title")?.value || "").trim();
      const minutes = Number(as$("as-w-min")?.value) || null;
      if (!thread || !title) return setErr("as-w-err", "pick an agent and say what to watch for");
      t.disabled = true;
      try {
        // The watch belongs to the assistant the tab is showing: the server stamps it from this id, so it lands in
        // THAT assistant's list and its notice wakes that assistant, not #1.
        await asPost("/api/assistant/watch", { thread, title, minutes, assistantId: frameSessionId() });
        renderAssistantWatches(true);
      } catch (err) {
        setErr("as-w-err", err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.id === "btn-as-rule" || t.dataset.asPadrule) {
      // The form belongs to the pane it sits in: `data-as-padrule` names that assistant, so #2's form reads #2's box
      // and the rule it adds lands on #2's own record.
      const who = isAssistant(t.dataset.asPadrule) ? t.dataset.asPadrule : selectedSessionId();
      const text = String(as$(padId("as-rule-text", who))?.value || "").trim();
      if (!text) return;
      t.disabled = true;
      try {
        await asPost("/api/assistant/rule", { text, assistantId: who });
        renderAssistantPad(true, who);
      } catch (err) {
        setErr(padId("as-pad-err", who), err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.id === "btn-as-notes" || t.dataset.asPadsave) {
      const who = isAssistant(t.dataset.asPadsave) ? t.dataset.asPadsave : selectedSessionId();
      await savePad(who, t);
      return;
    }

    if (t.id === "btn-as-role") {
      // Save writes the ROLE the picker shows: its name, its one line of remit, the short prompt its turns begin
      // with, and the long charter, in ONE write. The text is read from the boxes, not from the draft, because a
      // press is the moment the page must believe what it is looking at.
      const id = roleShown();
      const doc = roleLoadedFor();
      if (!doc) {
        setErr("as-role-err", "the role's text has not been read yet — pick the role again to retry");
        return;
      }
      const v = roleForm();
      const name = v.name.replace(/\s+/g, " ").trim();
      if (!name) {
        setErr("as-role-err", "a role needs a name — the first group has its box");
        as$("as-role-name")?.focus();
        return;
      }
      // The panel refuses an over-cap save WHOLE (413) and writes nothing, so it is not sent: the warning between the
      // box and the buttons already names the numbers, and a press that only turns that sentence into an error is
      // the wait this check exists to save. Save is disabled in the same state; this guard covers a keyboard press.
      const cap = Number(doc.cap) || 0;
      if (cap && v.text.length > cap) {
        setErr("as-role-err", `the charter is ${v.text.length} characters and the cap is ${cap} — prune the oldest changelog entries first`);
        paintRoleBox();
        return;
      }
      t.disabled = true;
      try {
        const d = await asPut("/api/assistant/role/charter", {
          roleId: id,
          name,
          description: v.description.replace(/[ \t\r\n]+/g, " ").trim(),
          prompt: v.prompt,
          text: v.text,
          expectMtime: doc.mtime,
        });
        // The answer is the role as it now reads on disk plus the library's metadata; the picker's label follows
        // from the state `asPut` already applied.
        roleDoc = {
          id: String(d.role?.id || id),
          name: String(d.role?.name || name),
          description: String(d.role?.description ?? v.description),
          prompt: String(d.prompt ?? v.prompt),
          text: String(d.text ?? v.text),
          cap: Number(d.cap) || cap,
          mtime: Number.isFinite(Number(d.mtime)) ? Number(d.mtime) : null,
        };
        roleDraft = null;
        roleAsk = null;
        roleErr = "";
        roleLoadedAt = Date.now();
        setErr("as-role-err", "");
        renderAssistantRole(true);
      } catch (err) {
        // A stale save (409) and an over-cap save (413) both land here as the server's own words: the reader is told
        // what to do about it rather than that something went wrong.
        setErr("as-role-err", err.message);
      } finally {
        t.disabled = false;
        paintRoleBox();
      }
      return;
    }

    // The inline row's two answers. "Keep editing" changes nothing at all: the boxes keep the reader's words and the
    // question goes.
    if (t.dataset.asRoleask) {
      const asked = roleAsk;
      const answer = String(t.dataset.asRoleask);
      roleAsk = null;
      if (!asked || answer !== "switch") {
        renderAssistantRole(true);
        return;
      }
      t.disabled = true;
      try {
        rolePick = asked.roleId;
        roleDoc = null;
        roleDraft = null;
        await loadRoleText(asked.roleId);
      } catch (err) {
        setErr("as-role-err", err.message);
        renderAssistantRole(true);
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.id === "btn-as-new-assistant") {
      // A new assistant is made from the role the editor shows: its own thread, its own rules and its own copy of
      // the role's charter. The role itself is not changed.
      const pick = roleShown();
      t.disabled = true;
      try {
        const d = await asPost("/api/assistant/assistants", { roleId: pick });
        const id = d.created?.id || "";
        showBanner(`assistant: ${d.created?.name || "a new assistant"} is up — thread ${d.created?.threadId || "?"}, its own charter and rules`);
        // Land the reader on the thing they just made: its own tab, its own Chat, its own intro box.
        if (id) setView({ assistant: id, subTab: SUBTABS[0] });
        else renderAssistantRole(true);
      } catch (err) {
        setErr("as-role-err", err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.id === "btn-as-role-newrole") {
      // Create role makes a copy of the role the editor shows and OPENS it here, so the reader names it in the first
      // group and saves. No dialog, no second name box: the name starts as "<role> copy", which the second press
      // changes.
      const from = roleShown();
      const base = roleMetaOf(from);
      const taken = new Set((assistantStateHome().assistant?.roles || []).map((r) => String(r.name || "").toLowerCase()));
      const stem = `${base?.name || "Role"} copy`;
      let name = stem;
      for (let n = 2; taken.has(name.toLowerCase()) && n < 100; n += 1) name = `${stem} ${n}`;
      t.disabled = true;
      try {
        const d = await asPost("/api/assistant/roles", { name, from });
        rolePick = String(d.role?.id || "");
        roleDoc = null;
        roleDraft = null;
        roleAsk = null;
        roleFailed = "";
        setErr("as-role-err", "");
        if (rolePick) await loadRoleText(rolePick);
        else renderAssistantRole(true);
      } catch (err) {
        setErr("as-role-err", err.message);
        renderAssistantRole(true);
      } finally {
        t.disabled = false;
      }
      return;
    }

    // The Settings role row's two presses. Restart is a turn-context rebuild on the server for THIS id only — it
    // drops that assistant's session send records, so its next turn carries the full charter under the role its
    // record now holds. Nothing here restarts the panel or calls the gateway, and the line under the row says exactly
    // what was rebuilt. Open Role tab is the panel-level tab, pointed at this assistant, for the charter itself.
    if (t.dataset.asRolerestart) {
      const own = t.dataset.asRolerestart;
      const n = String(own).replace(/^assistant-/, "");
      t.disabled = true;
      try {
        const d = await asPost("/api/assistant/role/restart", { assistantId: own });
        const who = d.target?.name || "this assistant";
        const roleName = d.role?.name || "its role";
        const again = Array.isArray(d.cleared) && d.cleared.length ? `, and the ${d.cleared.join(", the ")} go in full again` : ". Nothing had been sent yet this session, so its next turn is already a first turn";
        const pane = hostFor(own, "settings");
        if (pane) {
          pane.dataset.roleRestartNote = `Restarted ${who}'s turn context${d.live ? " (a turn was already running; the rebuild is its next one)" : ""} — its next turn is built from the ${roleName} role${again}. The panel and the gateway were not restarted.`;
        }
        setErr(`as-rolesave-err-${n}`, "");
      } catch (err) {
        setErr(`as-rolesave-err-${n}`, err.message);
      } finally {
        t.disabled = false;
      }
      renderAssistantSettings(own, true);
      return;
    }

    // THE HARD RESTART'S THREE PRESSES. The first only ARMS: it sets the float's armed flag and returns, with no request
    // and no state change, so a stray click cannot clear a conversation. Cancel disarms. The confirm posts once; the
    // answer's whole state rides back through `asPost` → `applyAssistant`, which repaints this assistant's tab on its
    // NEW thread — its Chat goes back to the intro, because that thread has no turn yet.
    if (t.dataset.asHardrestart) {
      const own = t.dataset.asHardrestart;
      hardRestartArmed.add(own);
      renderAssistantSettings(own, true);
      return;
    }

    if (t.dataset.asHardrestartCancel) {
      const own = t.dataset.asHardrestartCancel;
      hardRestartArmed.delete(own);
      renderAssistantSettings(own, true);
      return;
    }

    if (t.dataset.asHardrestartGo) {
      const own = t.dataset.asHardrestartGo;
      const n = String(own).replace(/^assistant-/, "");
      const pane = hostFor(own, "settings");
      t.disabled = true;
      try {
        const d = await asPost("/api/assistant/hard-restart", { assistantId: own });
        const who = d.target?.name || "this assistant";
        const from = d.target?.previousThread || "its old thread";
        const to = d.target?.threadId || "a new thread";
        if (pane) {
          pane.dataset.hardRestartNote =
            `Hard restarted ${who} — thread ${from} → ${to}. Its next turn is the first turn of a new session, ` +
            `carrying none of the old conversation; its queue, watches, charter, rules and settings were kept. ` +
            `The panel and the gateway were not restarted.`;
        }
        hardRestartArmed.delete(own);
        setErr(`as-hardrestart-err-${n}`, "");
      } catch (err) {
        // A live turn is a refusal with a reason to wait, not a failure: say it beside the question and leave the pair
        // armed, so the reader's next press (after stopping the turn) is the retry.
        setErr(`as-hardrestart-err-${n}`, err.message);
      } finally {
        t.disabled = false;
      }
      renderAssistantSettings(own, true);
      return;
    }

    // THE DELETE'S TWO PRESSES. The first is a DRY RUN: it asks the route what a second press would do, so a live
    // run or an open queue row is refused HERE, in the route's own sentence naming the run or the rows. The plan it
    // returns is what the confirmation names — the four files and the archive folder. The second press posts once;
    // the answer's assistant state is applied by asPost, and syncSessionTabs prunes the tab and the pane.
    if (t.dataset.asDelete) {
      const own = t.dataset.asDelete;
      const n = String(own).replace(/^assistant-/, "");
      const pane = hostFor(own, "settings");
      t.disabled = true;
      try {
        const d = await asPost("/api/assistant/delete", { assistantId: own, dryRun: true });
        deleteArmed.set(own, d.plan || null);
        if (pane) pane.dataset.deleteNote = "";
        setErr(`as-delete-err-${n}`, "");
      } catch (err) {
        // A refusal disarms: the route refused before mutating, so a second press would ask the same question and
        // get the same answer. The sentence is the route's, and it names the run or the rows.
        deleteArmed.delete(own);
        if (pane) pane.dataset.deleteNote = err.message;
        setErr(`as-delete-err-${n}`, err.message);
      } finally {
        t.disabled = false;
      }
      renderAssistantSettings(own, true);
      return;
    }

    if (t.dataset.asDeleteCancel) {
      const own = t.dataset.asDeleteCancel;
      deleteArmed.delete(own);
      const pane = hostFor(own, "settings");
      if (pane) pane.dataset.deleteNote = "";
      renderAssistantSettings(own, true);
      return;
    }

    if (t.dataset.asDeleteGo) {
      const own = t.dataset.asDeleteGo;
      const n = String(own).replace(/^assistant-/, "");
      t.disabled = true;
      try {
        const d = await asPost("/api/assistant/delete", { assistantId: own });
        deleteArmed.delete(own);
        showBanner(
          `${d.removed?.name || "The assistant"} was deleted — its record, queue, charter and notes are archived at ${d.archive?.dir || "the panel's assistant archive"}`,
        );
        setErr(`as-delete-err-${n}`, "");
        // A list tab (Role, Watchdog) falls back to the session the reader was last on, so a deleted id must not
        // stay there; and the float may have been ON the deleted assistant, in which case it moves to #1 before the
        // next paint, since the tab and its pane no longer exist by then.
        if (lastSession === own) lastSession = FIRST_ASSISTANT;
        if (assistantStateHome().assistantView?.assistant === own) {
          lastSession = FIRST_ASSISTANT;
          setView({ assistant: FIRST_ASSISTANT, subTab: "chat" });
        }
      } catch (err) {
        const pane = hostFor(own, "settings");
        if (pane) pane.dataset.deleteNote = err.message;
        setErr(`as-delete-err-${n}`, err.message);
        renderAssistantSettings(own, true);
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.dataset.asRoleopen) {
      // The panel-level Role editor is aimed at the ROLE this assistant runs: point its picker at that role, then
      // switch the view. `setView` persists the record, so a reload lands on the same tab.
      const open = t.dataset.asRoleopen;
      rolePick = String(sessionById(open)?.roleId || "");
      roleDoc = null;
      roleDraft = null;
      roleAsk = null;
      roleFailed = "";
      setView({ assistant: "role" });
      return;
    }

    // THE RENAME. Save posts the trimmed box to the SAME /api/assistant/settings route the knobs use, which writes the
    // name on the assistant's RECORD; the answer's assistant state repaints the tab row and this pane, so the label
    // moves with no reload. Empty is refused here (a visible line, no request) and again on the server; over 40 is
    // capped by the input's own maxlength and by the server's cap.
    if (t.dataset.asNamesave) {
      const id = t.dataset.asNamesave;
      const n = String(id).replace(/^assistant-/, "");
      const box = as$(`as-name-text-${n}`);
      const name = String(box?.value || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!name) {
        setErr(`as-name-err-${n}`, "a name cannot be empty — type one, or press Cancel to keep the current name");
        box?.focus();
        return;
      }
      t.disabled = true;
      try {
        const d = await asPost("/api/assistant/settings", { assistantId: id, name: name.slice(0, 40) });
        const pane = hostFor(id, "settings");
        const saved = d?.renamed?.target?.name || name;
        if (pane) {
          pane.dataset.nameNote = d?.renamed?.changed === false
            ? `That is already its name — ${saved} is what its record holds.`
            : `Saved — its tab and this float's header now read ${saved}. Its id, queue, thread, charter and state directory are unchanged.`;
        }
        setErr(`as-name-err-${n}`, "");
        // asPost already applied the answer's assistant state (the tab row is repainted); this repaints the pane the
        // reader is looking at so the input shows the stored name and the note explains the save.
        renderAssistantSettings(id, true);
      } catch (err) {
        setErr(`as-name-err-${n}`, err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.dataset.asNamecancel) {
      // Cancel is a local undo of the box, nothing else: the record was never written, so the stored name is what the
      // input is put back to.
      const id = t.dataset.asNamecancel;
      const n = String(id).replace(/^assistant-/, "");
      const box = as$(`as-name-text-${n}`);
      if (box) box.value = sessionById(id)?.name || "";
      setErr(`as-name-err-${n}`, "");
      const pane = hostFor(id, "settings");
      if (pane) pane.dataset.nameNote = "";
      const note = hostFor(id, "settings")?.querySelector(`[data-as-namestatus="${id}"]`);
      if (note) note.textContent = "";
      return;
    }

    if (t.id === "btn-as-aggressive-off") {
      t.disabled = true;
      try {
        await setAggressiveMode(false);
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.id === "btn-as-check") {
      t.disabled = true;
      try {
        await asPost("/api/assistant/check");
        renderAssistant();
      } catch (err) {
        setErr("as-set-err", err.message);
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.id === "btn-as-wake") {
      await say("What do you see on the board right now? Keep it to a few lines.", t);
      return;
    }
  });

  // A draft with no confident text starts with Send disabled (there is nothing to send); the moment the reader
  // writes an answer the button has to come alive, or the alert reads "write one" and then refuses it.
  as$("assistant")?.addEventListener("input", (e) => {
    // The Bridge policy box: remember the draft outside the DOM (a poll paints it back, never over it) and repaint
    // the size and the Save button in place. A full render here would rebuild the textarea and take the caret.
    const bridgeBox = e.target.closest?.("#as-bridge-policy-text");
    if (bridgeBox) {
      const loaded = String(bridgeData?.policy?.text ?? "");
      bridgeDraft = bridgeBox.value === loaded ? null : bridgeBox.value;
      bridgeSavedNote = "";
      const note = document.querySelector("[data-as-bridge-note]");
      if (note) note.textContent = "";
      bridgePolicyPaint();
      return;
    }
    // The role editor's four fields: remember the draft outside the DOM (a repaint paints it back) and repaint
    // the cap, the provenance line and Save in place. No full render here — it would take the caret out of a 20 KB
    // charter, or out of the name box the reader is halfway through.
    const roleField = e.target.closest?.("#as-role-name, #as-role-description, #as-role-prompt, #as-role-text");
    if (roleField) {
      noteRoleInput();
      return;
    }
    // The pad: the size against the cap, and Save disabled the moment the text is over it. No full render — that
    // would empty the box under the caret.
    const padBox = e.target.closest?.("[data-as-padbox]");
    if (padBox) {
      const who = padBox.dataset.asPadbox;
      const cap = Number(padBox.dataset.asCap) || 0;
      const len = String(padBox.value || "").length;
      const over = cap > 0 && len > cap;
      const hint = document.querySelector(`[data-as-padcap="${CSS.escape(who)}"]`);
      if (hint) {
        hint.textContent = cap ? `${len}/${cap} chars - a turn reads exactly ${cap}${over ? " · over the cap, Save is refused" : ""}` : "";
        hint.classList.toggle("is-bad", over);
      }
      const btn = document.querySelector(`[data-as-padsave="${CSS.escape(who)}"]`);
      if (btn) btn.disabled = over;
      return;
    }
    // A typed answer to a parked question: the Send button has to come alive as soon as there is one, or the
    // box reads "type your answer" and then refuses it.
    const q = e.target.closest?.("[data-as-qtext]");
    if (q) {
      const id = q.dataset.asQtext;
      const btn = document.querySelector(`[data-as-qsend="${CSS.escape(id)}"]`);
      if (btn) btn.disabled = !String(q.value || "").trim() && !parkedPicks.get(id)?.size;
      return;
    }
    const box = e.target.closest?.("[data-as-draft]");
    if (!box) return;
    const btn = document.querySelector(`[data-as-send="${CSS.escape(box.dataset.asDraft)}"]`);
    if (btn) btn.disabled = !String(box.value || "").trim();
  });

  // Ticks on a multi-select question are kept outside the DOM so a repaint cannot erase them, and Send is
  // enabled by a tick the same way it is by a typed answer.
  as$("assistant")?.addEventListener("change", (e) => {
    const box = e.target.closest?.("[data-as-qpick]");
    if (!box) return;
    const id = box.dataset.asQpick;
    const i = Number(box.dataset.qindex);
    const set = parkedPicks.get(id) || new Set();
    if (box.checked) set.add(i);
    else set.delete(i);
    if (set.size) parkedPicks.set(id, set);
    else parkedPicks.delete(id);
    box.closest(".as-qcheck")?.classList.toggle("on", box.checked);
    const typed = String(document.querySelector(`[data-as-qtext="${CSS.escape(id)}"]`)?.value || "").trim();
    const btn = document.querySelector(`[data-as-qsend="${CSS.escape(id)}"]`);
    if (btn) btn.disabled = !set.size && !typed;
  });

  // Settings apply the moment they change: a threshold that needs a Save button is a threshold the reader
  // will believe is live when it is not.
  as$("assistant")?.addEventListener("change", async (e) => {
    const el = e.target;
    if (el.dataset.asRolePick !== undefined) {
      // WHICH ROLE THE EDITOR SHOWS. Picking another role reads that role's own four fields; no assistant's record
      // moves — which role an assistant runs is its Settings' business. Typed words are the reader's, so a pick that
      // would discard them asks in the tab and leaves the boxes alone until they answer.
      const nextId = String(el.value || "");
      if (!nextId || nextId === roleShown()) {
        renderAssistantRole(true);
        return;
      }
      if (roleDirty()) {
        roleAsk = { kind: "switch", roleId: nextId };
        renderAssistantRole(true);
        return;
      }
      rolePick = nextId;
      roleDoc = null;
      roleDraft = null;
      roleAsk = null;
      await loadRoleText(nextId);
      return;
    }
    if (el.dataset.asSetrole) {
      // THE ROLE PICKER in Settings — the one control that changes a role. It writes the assistant's own record
      // through the role route, never a page-side copy, and it deliberately does NOT adopt the role's charter: the
      // text stays this assistant's own copy, edited in the Role tab.
      const own = el.dataset.asSetrole;
      const roleId = String(el.value || "");
      const n = String(own).replace(/^assistant-/, "");
      el.disabled = true;
      try {
        const d = await asPost("/api/assistant/role/pick", { assistantId: own, roleId, adopt: false });
        // The answer carries the whole assistant state (asPost applied it), so the repaint below reads the role the
        // server actually stored — a refused pick cannot leave the select claiming a job the record never took.
        const pane = hostFor(own, "settings");
        if (pane) pane.dataset.roleRestartNote = `Saved — ${d.target?.name || "this assistant"} runs the ${d.role?.name || "picked"} role. Press Restart role to rebuild its next turn from it.`;
        setErr(`as-rolesave-err-${n}`, "");
      } catch (err) {
        setErr(`as-rolesave-err-${n}`, err.message);
      } finally {
        el.disabled = false;
      }
      renderAssistantSettings(own, true);
      return;
    }
    if (el.dataset.asSet) {
      const key = el.dataset.asSet;
      // WHICH assistant this knob belongs to: #1's pane carries no id and posts exactly as it always has; a second
      // assistant's pane carries its own id, so its settings land in its own file and #1's are not touched.
      const forId = el.dataset.asFor || "";
      const value = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) : el.value;
      try {
        await asPost("/api/assistant/settings", { [key]: value, ...(forId ? { assistantId: forId } : {}) });
        // asPost already applied the assistant state its answer carried, so this repaint reads the stored value.
        // The pane that OWNS the key is the one repainted: the watchdog's keys are the panel's, an assistant's are its
        // own — and a key is never drawn in both, so one repaint is always enough.
        if (ownsWatchdog(key)) renderWatchdog(true);
        else renderAssistantSettings(forId || FIRST_ASSISTANT, true);
      } catch (err) {
        setErr(ownsWatchdog(key) ? "as-watchdog-err" : "as-set-err", err.message);
      }
      return;
    }
    if (el.dataset.asRule) {
      try {
        // The escalation table is the panel's one watchdog's (one value for the board), so its repaint is that pane's.
        await asPost("/api/assistant/settings", { rules: { [el.dataset.asRule]: el.value } });
        renderWatchdog(true);
      } catch (err) {
        setErr("as-watchdog-err", err.message);
      }
    }
  });

  // ---- the queue's controls ----------------------------------------------------------------------
  // The pane is rebuilt on every change, so the controls are delegated on the float rather than bound per row: a row
  // that vanished under a click cannot leave a dead listener behind. `data-as-qown` is WHICH assistant's queue the
  // control belongs to — a second assistant's pane must never write to Assistant #1's file — and `data-as-qid` is the
  // task. The add form reads its three fields from the pane's own ids, so a repaint cannot cross-wire two assistants'
  // forms.
  as$("assistant")?.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-as-qact]");
    if (!t) return;
    const own = t.dataset.asQown;
    const action = t.dataset.asQact;
    if (!own) return;
    const n = String(own).replace(/^assistant-/, "");
    if (action === "reload") {
      t.disabled = true;
      try {
        // A refresh is the reader asking the file for the truth: the line a refused drop left is about the order the
        // pane had before this read, so it does not survive it.
        queueDropNotes.delete(own);
        await loadQueue(own);
        renderAssistantQueue(own);
      } finally {
        t.disabled = false;
      }
      return;
    }
    if (action === "more") {
      // Append the next slice and repaint from the cache: the window is client-side, so this press owes no route.
      // `queueShown` lives outside the painter, which is why the next board tick repaints the same rows. The paint is
      // FORCED because the press leaves the caret on this button, inside the pane: the unforced guard exists to keep a
      // poll from taking a draft out of a text field, and a focused button is not a draft.
      queueShown.set(own, queueWindowOf(own) + QUEUE_MORE);
      renderAssistantQueue(own, true);
      return;
    }
    if (action === "pipeline") {
      // Where a task's pipeline comes from is the Settings Pipeline tab, so this press is that tab's own two calls —
      // toggleSettings(true) opens a closed Settings (and keeps an open one open), selectSettingsTab("pipeline") lands
      // it on Pipeline whatever tab it was showing. No route of its own and no second copy of the tab logic.
      //
      // The press must not ALSO reach app.js's document listener that closes Settings on a click outside it — this
      // button IS outside it — so it stops propagating exactly as the panel's own two openers (#btn-settings, the
      // title) do. Without this the window opens and is closed again inside the same click.
      e.stopPropagation();
      toggleSettings(true);
      selectSettingsTab("pipeline");
      return;
    }
    if (action === "add") {
      const titleEl = as$(`as-qtitle-${n}`);
      const detailEl = as$(`as-qdetail-${n}`);
      const filesEl = as$(`as-qfiles-${n}`);
      // THE WAVE THE ROW JOINS AS IT IS FILED (queue row 1766). The form used to have no wave field at all, so the one
      // door a reader presses could not file a row into a wave: the row landed with no membership and the wave's own
      // member list never counted the work. The id is sent under `wave`, the field the row's edit door takes and the
      // one the digest prints, and the route refuses an id the wave store does not hold by name rather than filing a
      // row outside the wave it names.
      const waveEl = as$(`as-qwave-${n}`);
      // THE ROW'S RUN BUDGET (queue row 915): the field the add door has carried since the row could name one. Read as
      // text here, refused by the route with the sentence that says what was wrong - so the check lives in ONE place
      // (lib/run-budget.js) and this form cannot disagree with a script posting the same number.
      const budgetEl = as$(`as-qbudget-${n}`);
      const pipeEl = as$(`as-qpipeline-${n}`);
      const stageEl = as$(`as-qstage-${n}`);
      // No owner picker: the owner IS the assistant whose page this is. A task is created into the queue the reader
      // is looking at, and the only way it changes hands is the explicit Move control on an existing row.
      const title = String(titleEl?.value || "").trim();
      if (!title) {
        setErr(`as-qerr-${n}`, "a task needs a title");
        titleEl?.focus();
        return;
      }
      // THE PAIR IS ONE CLAIM. A pipeline is a sequence, so a row filed onto one needs its starting stage: the route
      // refuses a bare pipeline, and saying so here means the reader reads it beside the field instead of after a
      // round trip. A stage with no pipeline cannot be assembled in the form (the stage picker is disabled until a
      // pipeline is chosen), and the route refuses that pair for a script that sends it.
      const pipeline = String(pipeEl?.value || "").trim();
      const stage = String(stageEl?.value || "").trim();
      if (pipeline && !stage) {
        setErr(`as-qerr-${n}`, `pipeline "${pipeline}" needs a starting stage - pick one, or pick none to let the assistant decide`);
        stageEl?.focus();
        return;
      }
      t.disabled = true;
      try {
        const filed = await queueAct(own, "add", {
          title,
          detail: String(detailEl?.value || "").trim(),
          files: String(filesEl?.value || "").trim(),
          owner: own,
          // Sent only when the reader typed one: an empty field is the row naming NO wave, which is the ordinary case,
          // not an empty id the route would have to refuse.
          ...(String(waveEl?.value || "").trim() ? { wave: String(waveEl.value).trim() } : {}),
          // Sent only when the reader typed one: an empty field is the row naming NO budget, which is the panel
          // default, not a zero the route would have to refuse.
          ...(String(budgetEl?.value || "").trim() ? { budget: String(budgetEl.value).trim() } : {}),
          ...(pipeline ? { pipeline, stage } : {}),
        });
        // THE OFFER THE FILING CAME WITH (queue row 1243). The add answer carries the ranked candidates for the row
        // it just filed, and the pane draws them above the list. The row is already written with the waveId the form
        // sent - none - so this is the offer, not a decision: the first press on a candidate is what attaches it.
        if (filed?.suggest && filed?.task) showQueueWaveSuggest(own, filed.task, filed.suggest);
      } finally {
        t.disabled = false;
      }
      return;
    }
    if (action === "reassign") {
      // The assistant is ON the pressed item (`data-as-qmove-to`) — the always-visible <select> that used to sit beside a
      // Move button is gone, and a name in the ➡️ popover IS the choice. The row's own owner is what the task IS; this
      // is where it is going, and the route records the hand-over on the task as movedFrom.
      const owner = String(t.dataset.asQmoveTo || "").trim();
      if (!owner) return setErr(`as-qerr-${n}`, "pick the assistant to move it to");
      closeQueueMove();
      t.disabled = true;
      try {
        await queueAct(own, "reassign", { id: Number(t.dataset.asQid), owner });
      } finally {
        t.disabled = false;
      }
      return;
    }
    if (action === "delete") {
      t.disabled = true;
      try {
        await queueAct(own, "delete", { id: Number(t.dataset.asQid) });
      } finally {
        t.disabled = false;
      }
      return;
    }
    if (action === "continue") {
      // THE ONE PRESS A CAPPED ROW OFFERS (queue row 1625). The route cuts a NEW session in this row's own tree and
      // writes the row itself, so this handler owns no part of the brief: it stops the click (the card's body under it
      // is the console opener), posts, and shows the route's own sentence when it refuses - a lane re-taken meanwhile,
      // or a row that is not capped, are sentences the reader must read rather than a silent no-op.
      e.stopPropagation();
      t.disabled = true;
      try {
        const out = await queueAct(own, "continue", { id: Number(t.dataset.asQid) });
        if (out?.ok) {
          // The row is running again on a new session; the pane has already repainted from the answer. Say which tree,
          // because "continued" with no place is no better than the STALE chip it replaced.
          queueDropNotes.set(own, `#${out.taskId} continued in ${out.tree} (${out.cap?.calls || "?"} of ${out.cap?.cap || 200} calls spent, ${out.todos || 0} TODO item${out.todos === 1 ? "" : "s"} carried) - new run ${out.runId || out.jobId}`);
          renderAssistantQueue(own, true);
        }
      } finally {
        t.disabled = false;
      }
      return;
    }
    if (action === "requeue") {
      // THE REPAIR A STALE ROW OFFERS (row 570). The press is drawn inside the card's body, which is the console
      // opener, so it stops here: a repair that also opened a console (and a run the reader did not ask for) would be
      // two actions on one press. The route judges the row against the store and refuses a row not running or a live
      // one, so this handler does not have to decide - it shows the route's own sentence when it refuses.
      e.stopPropagation();
      t.disabled = true;
      try {
        await queueAct(own, "requeue", { id: Number(t.dataset.asQid) });
      } finally {
        t.disabled = false;
      }
      return;
    }
    if (action === "wave") {
      // THE ONE ATTACH THE OFFER MAKES (queue row 1243). The candidate button carries the wave id; this is the queue's
      // own edit door, the only write that moves a row's membership, and it is a PRESS: nothing about the offer
      // applied itself, and a row filed with no wave still has none until this line runs.
      const wave = String(t.dataset.asQwaveId || "").trim();
      if (!wave) return setErr(`as-qerr-${n}`, "that candidate carries no wave id - the store may have changed since the list was read; press the chip again");
      t.disabled = true;
      try {
        await queueAct(own, "edit", { id: Number(t.dataset.asQid), wave });
      } finally {
        t.disabled = false;
      }
      closeQueueWaveSuggest(own);
      return;
    }
    if (action === "wave-close") {
      // Closing the offer writes nothing: the row keeps its place, its state and its lack of a wave.
      closeQueueWaveSuggest(own);
      return;
    }
    if (["queued", "running", "parked", "done"].includes(action)) {
      t.disabled = true;
      try {
        await queueAct(own, "state", { id: Number(t.dataset.asQid), state: action });
      } finally {
        t.disabled = false;
      }
      return;
    }
  });

  // The add form's pipeline picker is its stage picker's one source: choosing a pipeline replaces the stage list with
  // that pipeline's own stages, so the pair the form posts is always one the bundle draws. Delegated like every other
  // control on the pane, and a change on anything else is ignored.
  as$("assistant")?.addEventListener("change", (e) => {
    const pipe = e.target.closest?.("[data-as-qpipeline]");
    if (pipe) fillQueueStages(pipe);
  });

  // Opening the add form is when its pickers are needed, and the only moment the catalogue is read: one route read,
  // cached for a minute, and filled in place so the disclosure the reader just opened stays open.
  as$("assistant")?.addEventListener("click", (e) => {
    const summary = e.target.closest?.(".as-qadd > summary");
    if (!summary) return;
    const fold = summary.parentElement;
    if (fold && !fold.open) void loadQueueCatalogue();
  });

  // ---- the queue cards' drag ----------------------------------------------------------------------
  // Delegated from the float, exactly like the controls above: the pane is rebuilt on every change, so a listener
  // bound per card would die with the node it was bound to. `pointercancel` is the browser taking the gesture back (a
  // touch scroll), and it ends the drag the same way a release does. The guard is CAPTURE, because the row body's
  // opener is a bubble listener on this same element and the click a drag leaves behind must never reach it.
  //
  // A fresh PRESS is what tells the two clicks apart: the one a drag leaves behind arrives with no pointerdown of its
  // own, so any new press clears the stamp and its click belongs to the reader.
  as$("assistant")?.addEventListener("pointerdown", (e) => {
    queueDragReset();
    queueCardDown(e);
  });
  window.addEventListener("pointermove", queueCardMove);
  window.addEventListener("pointerup", () => void queueCardUp(false));
  window.addEventListener("pointercancel", () => void queueCardUp(true));
  as$("assistant")?.addEventListener("click", queueCardClickGuard, true);

  // The watch countdown: one tick a second, painting only the clocks on screen. It returns immediately when the
  // panel is closed or another tab is showing, so a board of quiet cards pays nothing for it.
  setInterval(paintWatchClocks, 1000);

  // The message board's read, on the same clock the rest of the panel refreshes on, and only while its tab
  // is the one on screen: a reader of the server's view costs nothing while nobody is looking at it. A
  // repaint is skipped while the reader has text selected in the pane — the board is a thing you read and
  // copy out of, and yanking a selection out from under them every fifteen seconds is worse than a stale
  // relative time.
  setInterval(() => {
    const view = assistantStateHome().assistantView;
    if (!assistantStateHome().assistantOpen || view?.subTab !== "messages" || !isAssistant(view.assistant) || document.hidden) return;
    const host = hostFor(view.assistant, "messages");
    const sel = window.getSelection?.();
    if (host && sel && !sel.isCollapsed && sel.anchorNode && host.contains(sel.anchorNode)) return;
    void loadMessages(true);
  }, MSG_REFRESH_MS);

  // ---- the frame's gestures: the rail's edge, and the float's bar and corner ---------------------
  //
  // One listener set for both modes, because they are one thing — the reader sizing and placing the pane they are
  // reading. Which gesture a press starts is decided by the FRAME the pane is in at that moment, so a setting that
  // changed under the pointer cannot leave the wrong drag half-finished.
  (() => {
    const el = as$("assistant");
    const split = as$("as-split");
    const bar = el?.querySelector(".as-bar");
    if (!el || !split) return;

    // A press that never travels this far is a click, not a drag: clicking the edge is what readers do to focus
    // something, and it must leave the frame exactly as it was.
    const DRAG_THRESHOLD = 3;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    let press = null;

    // `kind` is the gesture, not the element: the rail has one (its width) and the float has two (its bar and its
    // corner). Every length below starts as a CLIENT measurement — the unit a pointer arrives in — and is written back
    // through `cssPx`, because a style length is a layout one the page zoom scales.
    const onDown = (e, kind, captureEl) => {
      if (e.button !== 0) return;
      // The bar is a row of buttons too: a press on one of them is that button's, not the pane's.
      if (kind === "float-move" && e.target.closest("button,input,select,textarea,a")) return;
      press = { kind, px: e.clientX, py: e.clientY, moved: false, z: zoomScale(), box: el.getBoundingClientRect(), w: dockWidth() };
      // Hold the pointer for the length of the gesture: without capture it leaves the pane (and the window) and the
      // moves stop arriving, so a release out there never ends the drag we started in here.
      try {
        captureEl.setPointerCapture(e.pointerId);
      } catch {
        /* older pointer stacks: the window listeners below still carry the gesture */
      }
      e.preventDefault();
    };

    const onMove = (e) => {
      if (!press) return;
      const d = press;
      const dx = e.clientX - d.px;
      const dy = e.clientY - d.py;
      if (!d.moved) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        d.moved = true;
        el.classList.add(d.kind === "dock-width" ? "is-splitting" : "is-moving");
        // Growing the pane hands the room to a turn's console, so a drag with everything folded opens the newest
        // turn first: a folded turn has no console on the page for the room to land in.
        if (d.kind !== "float-move") openNewestTurn();
      }
      // Growing the pane hands its room to a turn's console, and a folded transcript has none on the page at all:
      // `openNewestTurn` above opens the newest turn, and the height it draws at THIS frame is the number every move
      // below hands the frame's gain to. A repaint that has not reached the DOM yet is retried on the next move rather
      // than leaving the drag with nothing to hand the room to.
      if (d.kind === "float-size" && !d.out) {
        paintSlackTurn();
        const out = slackConsole();
        if (out) d.out = { floor: consoleFloor(out), h: out.getBoundingClientRect().height };
      }
      const { vw, vh } = viewportBox();
      const z = d.z || 1;
      // The rail: the pointer travels in client px and the width is a layout length, so the zoom divides it. Dragging
      // the edge LEFT widens the rail, which is the direction the pointer is moving.
      if (d.kind === "dock-width") {
        assistantStateHome().assistantWidth = d.w - dx / z;
        paintDock();
        queueSlackPaint();
        return;
      }
      // The float's bar: keep the whole window inside the layout viewport. A frame already outside the box (a rect
      // remembered on a bigger screen) is left where it is until the drag pulls it back in — snapping it to the edge
      // here would jump the window on the grab itself — and the clamp's overshoot is absorbed into the gesture's own
      // origin, or the pointer has to walk it back before the window stirs.
      if (d.kind === "float-move") {
        const w = Math.min(d.box.width, vw - 2 * FLOAT_EDGE);
        const h = Math.min(d.box.height, vh - 2 * FLOAT_EDGE);
        const maxX = Math.max(FLOAT_EDGE, vw - w - FLOAT_EDGE);
        const maxY = Math.max(FLOAT_EDGE, vh - h - FLOAT_EDGE);
        const x = clamp(d.box.left + dx, Math.min(FLOAT_EDGE, d.box.left), Math.max(maxX, d.box.left));
        const y = clamp(d.box.top + dy, Math.min(FLOAT_EDGE, d.box.top), Math.max(maxY, d.box.top));
        el.style.left = cssPx(x, z);
        el.style.top = cssPx(y, z);
        el.style.right = "auto";
        el.style.bottom = "auto";
        d.px += d.box.left + dx - x;
        d.py += d.box.top + dy - y;
        return;
      }
      // The float's bottom-right corner: the left and top edges stay where they are, the corner travels by EXACTLY the
      // pointer's own travel (`dx`/`dy`, both measured from the press), and neither dimension is ever asked for LESS
      // than the frame already has — a frame taller than the room left would otherwise snap down on the first pixel of
      // the drag. The press's own inset inside the corner (`grab`, up to the handle's 16px) is deliberately KEPT: the
      // frame must not yank its corner onto the cursor on the first move, which is the "jump" a resize cannot have.
      const w = clamp(d.box.width + dx, FLOAT_MIN_W, Math.max(d.box.width, vw - FLOAT_EDGE - d.box.left));
      const h = clamp(d.box.height + dy, FLOAT_MIN_H, Math.max(d.box.height, vh - FLOAT_EDGE - d.box.top));
      el.style.width = cssPx(w, z);
      el.style.height = cssPx(h, z);
      // The room the frame just gained goes to the console the reader is reading, WRITTEN on the box. `.is-slack`
      // alone cannot do it: the flex grows into free space only, and an overflowing transcript has none. The gain is
      // read back off the DRAWN frame after the clamp - so a drag past the window's edge, or the floor, hands over
      // nothing - and floored at the console's own min-height, which is what makes the drag monotonic both ways
      // instead of letting a wider frame's reflow draw a shorter console.
      const cons = d.out ? slackConsole() : null;
      if (cons) {
        const drawn = el.getBoundingClientRect().height - d.box.height;
        const outH = consoleDragHeight(d.out.h, drawn, d.out.floor);
        // Through the SAME one writer the console's own corner uses (setOutHeight, public/board/console.js): a
        // second path that wrote `style.height` here is how this box ended up with two geometries.
        if (typeof setOutHeight === "function") setOutHeight(cons, outH / (z || 1));
        // The cap with it: the sheet's open-turn rule says `max-height: none`, so a flex-grow on a later paint would
        // hand the console more than the drag did; pinning the cap keeps the number the drag wrote.
        cons.style.maxHeight = cssPx(outH, z);
      }
      queueSlackPaint();
    };

    const onUp = () => {
      if (!press) return;
      const d = press;
      press = null;
      el.classList.remove("is-splitting", "is-moving");
      if (!d.moved) return; // a click: nothing was dragged, so nothing is remembered
      if (d.kind === "dock-width") {
        // Store what the clamp actually drew, not the raw pointer position: a drag past the cap must not remember a
        // width the rail can never have.
        assistantStateHome().assistantWidth = dockWidth();
        writeDockWidth(assistantStateHome().assistantWidth);
        return;
      }
      // The float is remembered where the reader left it: the drawn rect, measured back after the clamp.
      const r = el.getBoundingClientRect();
      assistantStateHome().assistantFloat = { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
      writeFloatRect(assistantStateHome().assistantFloat);
      // The console keeps the size the drag gave it through the store a console drag writes, so the rebuild that
      // replaces the node (a new turn, a fold, a reload) puts the number back on the box that follows it.
      const cons = d.out ? slackConsole() : null;
      if (cons?.dataset.out && typeof rememberOutHeight === "function") {
        rememberOutHeight(cons.dataset.out, Math.round(cons.getBoundingClientRect().height / (d.z || 1)));
      }
    };

    split.addEventListener("pointerdown", (e) => onDown(e, floating() ? "float-size" : "dock-width", split));
    if (bar) bar.addEventListener("pointerdown", (e) => { if (floating()) onDown(e, "float-move", bar); });
    // THE FLOAT'S CORNER IS ROUND, AND THAT IS WHAT MAKES ITS GRAB DEAD. The handle's 16x16 box sits inside the
    // float's 10px corner radius with `overflow: hidden` on the float, so the last pixels of the handle are clipped
    // out of every hit area: a press on the corner a reader aims at does not reach the handle, does not even reach
    // the pane, and lands on the BOARD under the window. The reader grabs the grip and drags, and nothing resizes.
    // Claim that band in CAPTURE, before anything under the float can act on the press, and start the same
    // `float-size` gesture the handle starts. Only a press on the board or the pane is given up: one that belongs to
    // Settings, a banner or a popup is that layer's, even when it sits over the float's corner.
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button !== 0 || press || !floating()) return;
        // A closed pane has no corner: `getBoundingClientRect` on a `[hidden]` float is four zeros, and every press
        // near the window's own top-left would read as a corner grab.
        if (el.hidden) return;
        if (!e.target?.closest?.(".shell, main, body")) return;
        const r = el.getBoundingClientRect();
        if (e.clientX < r.right - FLOAT_GRAB || e.clientY < r.bottom - FLOAT_GRAB) return;
        e.stopPropagation();
        onDown(e, "float-size", el);
      },
      true,
    );
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  })();

  // Which way the chat is being read: the reader's own scroll decides whether a repaint lands on the newest
  // turn or holds their place. Ours (pinChatToBottom) lands at the bottom, which is what "pinned" means.
  document.addEventListener(
    "scroll",
    (e) => {
      const body = e.target;
      if (!body?.matches?.("[data-subpane=\"chat\"] > .job > .job-body")) return;
      chatPinned = body.scrollTop + body.clientHeight >= body.scrollHeight - 8;
    },
    true,
  );

  // The rail is sized against the window, so a resize re-measures it: a narrower window caps the width at half of
  // it, and a topbar that wrapped to a second row moves the rail's top edge down with it.
  window.addEventListener("resize", () => {
    if (!assistantStateHome().assistantOpen) return;
    applyFrame(true);
    // The pane just changed height: the room goes to the open turn's console, not to the spacer above it.
    queueSlackPaint();
  });

  // The topbar's height is not a constant — it wraps — and the rail is pinned under it. Follow it rather than
  // assume it, and only while the pane is on screen.
  if (typeof ResizeObserver === "function") {
    const bar = document.querySelector(".topbar");
    if (bar) new ResizeObserver(() => { if (assistantStateHome().assistantOpen) applyFrame(true); }).observe(bar);
  }

  // ---- the focus walk: Ctrl+P and Ctrl+Shift+P (queue row 1606) ---------------------------------
  //
  // WHAT THIS IS, in the reader's four decisions:
  //
  //   * a stop is every text box that took focus - input, textarea, contenteditable - most recent first, deduped;
  //   * a stop is a box the READER typed in, and only that (queue row 1624): a box drawn inside a turn whose head
  //     carries an origin chip - the assistant's own turn, a steer, a clarify's question, a watch, a queued reply -
  //     never enters the ledger at all, so the hundred stops are the reader's own inputs;
  //   * repeated Ctrl+P walks one stop FURTHER BACK through that ledger WITHOUT reordering it, and the box the walk
  //     stops on becomes the head, so two boxes toggle on one press each way and a third is one press further;
  //   * Ctrl+Shift+P walks forward toward the head, and both ends wrap;
  //   * the ledger is this browser's, under `wtgui.focusWalk`, capped at 100.
  //
  // The arithmetic and the ledger are public/core/focus-history.js (no DOM there, unit-tested by
  // test/focus-history.test.js); this file owns the two halves that need a page: WHAT a box's stable key is, and
  // WHICH box a key still names.
  //
  // WHY THE ORDER AND THE CURSOR ARE TWO THINGS. `record` writes the ledger's order, and only a REAL focus calls it.
  // A landing focuses a box too, and that focus must not be recorded as a new stop: re-recording it would put it
  // back at the head, and three boxes would toggle between two of them forever. `landingKey` is the one focus this
  // page ignores, and `walkAt` is the cursor a press moves - the order never moves with it.
  //
  // AND THE BOX MAY NOT BE ON SCREEN. A press that calls focus() on a node inside `display: none` moves nothing, so
  // landing resolves the box first, then opens what holds it the way the panel's own jumps do - the float if it is
  // closed, the assistant's tab if the box lives on another one, a folded card through the card's own book, a folded
  // fixed card (the Unattached agents card boots folded) through its own press - and only then puts the caret in it.
  // An entry whose box the page no longer draws is STEPPED OVER rather than landed nowhere, and so is a box that
  // still has no layout once its containers are open. A box under a folded PROJECT row is one of those: the board's
  // own jump would unfold the reader's whole tree to reach it, which is a bigger move than this chord makes, so the
  // walk steps on and the press lands somewhere the reader can see.
  const focusHistory = globalThis.wtFocusHistory || null;

  // This browser's storage, or null when the browser refuses it: the walk still holds what it has in memory.
  function focusStorage() {
    try {
      return globalThis.localStorage || null;
    } catch {
      return null;
    }
  }

  // The ledger, read once at load; written on every real focus.
  let focusStops = focusHistory ? focusHistory.read(focusStorage()) : [];
  // The cursor the presses walk: 0 is the head (the most recently focused box) until a press moves it.
  let walkAt = 0;
  // The key a landing is focusing right now, so its own focusin is not recorded as a new stop.
  let landingKey = "";

  // The input types that hold a CARET. A checkbox, a radio and a range are controls that take focus and hold none;
  // a walk that stopped on one would be a press that goes nowhere.
  const TEXT_INPUT_TYPES = new Set(["", "text", "search", "email", "url", "tel", "password", "number", "date", "time", "datetime-local", "month", "week"]);

  /**
   * The text box a node belongs to, or null when it is not one the reader can type in: the chipbox itself rather
   * than the chip inside it (a chip carries contenteditable="false"), the OUTER contenteditable when one is nested in
   * another, and nothing for a control with no caret, a disabled box or a read-only one (a reply box while its press
   * is still in flight).
   */
  function textBoxOf(node) {
    const el = node && node.nodeType === 1 ? node : null;
    if (!el) return null;
    let box = el.closest?.("input, textarea, [contenteditable]") || null;
    while (box && box.getAttribute?.("contenteditable") === "false") {
      box = box.parentElement?.closest?.("input, textarea, [contenteditable]") || null;
    }
    if (!box) return null;
    while (box.parentElement?.isContentEditable) box = box.parentElement;
    if (box.tagName === "INPUT" && !TEXT_INPUT_TYPES.has(String(box.type || "").toLowerCase())) return null;
    if (box.disabled || box.readOnly) return null;
    return box;
  }

  /** A box's ROLE in its card. It is half of a thread key, so two boxes in one card cannot share one stop. */
  function boxRole(el) {
    const data = el.dataset || {};
    if (el.classList?.contains("reply-box") || data.reply) return "reply";
    if (data.asDraft) return "draft";
    if (data.asQtext) return "qtext";
    if (data.asPadbox) return "pad";
    if (data.initNotefield) return `init-${data.initNotefield}`;
    if (data.initField) return `init-new-${data.initField}`;
    if (data.waveField) return `wave-${data.waveField}`;
    if (el.classList?.contains("tq-other")) return "question-other";
    if (data.chipbox) return `chip-${data.chipbox}`;
    return el.tagName === "TEXTAREA" ? "textarea" : "box";
  }

  // WHO DREW THE BOX (queue row 1624). THE WALK IS THE READER'S RECENT INPUTS, and a turn the assistant, a wake, a
  // watch, a question or another seat started is not one of them: the reader reported Ctrl+P landing on boxes inside
  // worker-agent turns, which he never typed in. A turn's head says where it came from in one place - the purple chip
  // it draws - and that chip carries the origin as DATA (`data-origin-kind`, written by public/turns.js `originHtml`
  // from `turn.origin.kind`), so the page answers "whose turn is this box in" from the DOM the chip is already drawn
  // in and never from the words the chip happens to say. `data-origin` on the head is read FIRST, so an origin
  // stamped on the head itself wins if the turn surface ever puts one there.
  //
  // A BOX OUTSIDE EVERY TURN answers "" and stays a stop: a card's composer, the board's prompt field, the
  // assistant's own panels. A turn with no origin record draws no chip and answers "" too - an absent record is not
  // evidence against the reader, and the ledger must not stop walking the boxes it has always walked because a turn
  // predates the record.
  function turnOriginOf(box) {
    const turn = box && box.closest ? box.closest(".turn") : null;
    if (!turn) return "";
    const head = turn.querySelector("[data-turn-head]") || turn.querySelector(".turn-head") || null;
    if (!head) return "";
    const own = String(head.getAttribute("data-origin") || "").trim();
    if (own) return own;
    const chip = head.querySelector(".turn-origin[data-origin-kind]");
    return chip ? String(chip.getAttribute("data-origin-kind") || "").trim() : "";
  }

  /** The stop a box is: its stable key, the thread whose card drew it, the assistant that thread belongs to, and whose
   *  turn (if any) draws it - the origin the ledger filters on. */
  function stopOf(box) {
    if (!box || !focusHistory) return null;
    const card = box.closest?.(".job[data-thread]") || null;
    const thread = card ? String(card.dataset.thread || "") : "";
    const role = boxRole(box);
    const key = focusHistory.stopKey({ id: box.id || "", thread, role });
    if (!key) return null;
    return { key, thread, role, assistant: thread ? assistantIdOfThread(thread) || "" : "", origin: turnOriginOf(box) };
  }

  /** Does this node have a box on screen? A node inside `display: none` has no client rects at all. */
  function hasLayout(el) {
    return Boolean(el && el.isConnected && typeof el.getClientRects === "function" && el.getClientRects().length > 0);
  }

  /**
   * The box a stop names, if the page still draws it. Two hosts can draw one thread (a reply box in the board's
   * card and in the float's), so one that has a box on screen wins - landing should not have to open a panel for a
   * thread the reader can already see.
   */
  function boxForStop(entry) {
    if (!focusHistory || !entry) return null;
    const parts = focusHistory.keyParts(entry.key);
    if (parts.id) return document.getElementById(parts.id);
    if (!parts.thread) return null;
    const boxes = [];
    for (const card of document.querySelectorAll(`.job[data-thread="${CSS.escape(parts.thread)}"]`)) {
      for (const candidate of card.querySelectorAll("input, textarea, [contenteditable]")) {
        const box = textBoxOf(candidate);
        if (box && boxRole(box) === parts.role && !boxes.includes(box)) boxes.push(box);
      }
    }
    return boxes.find(hasLayout) || boxes[0] || null;
  }

  /**
   * A folded conversation card is opened through the book the card is drawn from, then repainted by the host that
   * draws it. The card's own head press does the same thing (app.js toggleJob); the float's card needs the float's
   * own repaint, because renderConversation would rebuild the BOARD's copy of a thread the float is drawing and the
   * float's card would stay folded.
   */
  function openFoldedCard(el) {
    const card = el.closest?.(".job");
    if (!card || !card.classList.contains("collapsed")) return false;
    const thread = String(card.dataset.thread || "");
    if (!thread) return false;
    const inFloat = Boolean(card.closest("#assistant"));
    if (typeof toggleJob === "function") toggleJob(thread);
    else if (assistantStateHome().collapsedJobs && typeof assistantStateHome().collapsedJobs.delete === "function") assistantStateHome().collapsedJobs.delete(thread);
    if (inFloat) renderAssistantChat(assistantIdOfThread(thread) || activeSessionId());
    return true;
  }

  /**
   * A folded FIXED card is opened by its own press - app.js toggleFixed, which is what a click on its head runs. The
   * Unattached agents card ships folded and is click-only (row 993), and that rule is about a JUMP not moving the
   * reader into a card they did not ask for; this press is the reader asking, by name, for a box inside it.
   */
  function openFoldedSection(el) {
    const sec = el.closest?.("section.project.fixed-collapsed");
    if (!sec || !sec.id || typeof toggleFixed !== "function") return false;
    toggleFixed(sec.id);
    return true;
  }

  // ---- the landing's flash: the box the walk lands in, not its card (queue row 1613) ---------------------------
  //
  // A Ctrl+P walk is followed with the eye, and the caret alone is a two-pixel mark in a wall of text: the box the
  // press lands in flashes and fades once, so the eye finds it. This is the panel's OWN flash, not a new one - the
  // class plus removal timer that public/feedback.css already draws for `.job.flash-clarify` (the flash-clarify-ring
  // keyframe, 2px inset ring and a 12px glow fading to nothing) - put on the BOX (input, textarea, contenteditable)
  // rather than on the card: the card is a place, the box is what took the caret.
  //
  // THE LENGTH IS THE READER'S, read the way the card's own flash reads it (initFlashMs above): `--flash-ring` is the
  // property Settings > Board > Flash time writes onto the document root, and the sheet's animation runs at the same
  // variable, so the timer and the animation cannot disagree. 1300 ms is the sheet's own fallback, not a second
  // opinion about the number.
  //
  // AND IT IS ASKED FOR AFTER THE FOCUS, never before. landStop opens the float, the assistant's tab, a folded card or
  // a folded fixed card first, so a box inside a card that was folded is flashed once it is VISIBLE: a class put on a
  // node inside `display: none` animates where nobody can see it, and is gone before its card is painted.
  const FOCUS_FLASH = "flash-focus";
  const FOCUS_FLASH_MS = 1300;
  function focusFlashMs() {
    try {
      const raw = getComputedStyle(document.documentElement).getPropertyValue("--flash-ring").trim();
      const ms = parseFloat(raw);
      if (Number.isFinite(ms) && ms > 0) return ms;
    } catch {
      /* no computed style (a test harness): the fallback below */
    }
    return FOCUS_FLASH_MS;
  }
  /** Flash one box: the class on, the class back off when the reader's flash time is up. */
  function flashLandedBox(box) {
    if (!box || !box.classList) return;
    // A box that is already flashing KEEPS the animation it has: re-adding the class restarts the fade under the
    // reader's eye, and the timer it already carries is counting down to taking the class back (the guard
    // clarify-history.js puts on the same flash).
    if (box.classList.contains(FOCUS_FLASH)) return;
    void box.offsetWidth; // a node that just arrived has no animation to restart, but the reflow makes it deterministic
    box.classList.add(FOCUS_FLASH);
    clearTimeout(box._focusFlashT);
    box._focusFlashT = setTimeout(() => {
      box.classList.remove(FOCUS_FLASH);
      box._focusFlashT = null;
    }, focusFlashMs() + 40);
  }

  /**
   * Put the caret in one stop, opening whatever holds it first. False means the box is not on the page any more (or
   * still has no layout once its containers are open), and the walk steps over it.
   */
  function landStop(entry) {
    if (!entry) return false;
    let box = boxForStop(entry);
    const own = String(entry.assistant || "").trim();
    // ANOTHER ASSISTANT'S CARD may not be drawn at all until that tab is the one on screen, so the panel's own jump
    // (setView through showAssistantPane) runs first and the box is looked for again.
    if (!box && own && isAssistant(own)) {
      if (!assistantStateHome().assistantOpen) toggleAssistant(true);
      showAssistantPane(own, "chat");
      box = boxForStop(entry);
    }
    if (!box) return false;
    if (!hasLayout(box)) {
      // Four different doors, and a box can need more than one of them: a reply box in a folded card inside the
      // folded Unattached agents card. Each is the reader's own press, run by name.
      let el = box;
      if (el.closest("#assistant") && !assistantStateHome().assistantOpen) {
        toggleAssistant(true);
        el = boxForStop(entry) || el;
      }
      if (own && isAssistant(own) && (assistantStateHome().assistantView?.assistant !== own || (assistantStateHome().assistantView?.subTab || "chat") !== "chat")) {
        showAssistantPane(own, "chat");
        el = boxForStop(entry) || el;
      }
      if (openFoldedCard(el)) el = boxForStop(entry) || el;
      if (openFoldedSection(el)) el = boxForStop(entry) || el;
      box = el;
    }
    if (!box || !hasLayout(box)) return false;
    // The caret goes where the reader can see it: the box is brought into the middle of the band first, then focused
    // without letting the browser scroll a second time - the pair the panel's own prefilled composer uses.
    box.scrollIntoView({ block: "center", behavior: "auto" });
    const landing = entry.key;
    landingKey = landing;
    try {
      box.focus({ preventScroll: true });
    } finally {
      if (landingKey === landing) landingKey = "";
    }
    if (document.activeElement !== box) return false;
    // THE FLASH GOES ON THE BOX THAT TOOK THE CARET, and it is asked for HERE rather than in walkFocus because this is
    // the only place that knows the node the landing really focused - after every door it had to open to make the box
    // visible. The caret stays where it is: the flash is a class, never a second focus.
    flashLandedBox(box);
    return true;
  }

  /**
   * Take the boxes the reader did not type in OUT of the ledger (queue row 1624), and write the rest back.
   *
   * THE LEDGER ALREADY IN THIS BROWSER IS THE POINT. Refusing a non-human box at record time keeps the ledger clean
   * from now on, but stops recorded before that rule are still stored, and skipping them during the walk would leave
   * them holding places in the hundred - which is the half the reader asked for ("keep it out of the ledger, not
   * merely skipped"). So a press (and every real focus, which is when this page has a fresh DOM to ask) re-resolves
   * each stop and drops the ones whose box now sits inside a turn the reader did not start.
   *
   * A STOP THAT DOES NOT RESOLVE IS KEPT, and that is deliberate: a card under a folded project, a float that is
   * closed, a turn that is paged off the card all draw no box right now, and "not on the page this second" is not
   * "not the reader's". Only a box the page DOES draw, inside a turn with a non-human origin, leaves.
   */
  function pruneFocusLedger() {
    if (!focusHistory || !focusStops.length) return;
    const kept = focusStops.filter((entry) => {
      if (!focusHistory.isHumanOrigin(entry.origin)) return false;
      const box = boxForStop(entry);
      return !box || focusHistory.isHumanOrigin(turnOriginOf(box));
    });
    if (kept.length === focusStops.length) return;
    focusStops = focusHistory.write(focusStorage(), kept);
    walkAt = Math.min(walkAt, Math.max(0, focusStops.length - 1));
  }

  /**
   * One press: the next stop that RESOLVES and can be landed on, one step further back (`dir` 1) or forward toward
   * the head (`dir` -1). The cursor moves only when a box was really focused, so a press that lands nowhere does not
   * lose the walk's place - and the order of the ledger is never touched here.
   */
  function walkFocus(dir) {
    if (!focusHistory) return false;
    pruneFocusLedger();
    if (!focusStops.length) return false;
    let at = walkAt;
    for (let tries = 0; tries < focusStops.length; tries += 1) {
      const step = focusHistory.walk(focusStops, at, dir, (entry) => Boolean(boxForStop(entry)));
      if (!step.entry) return false;
      if (landStop(step.entry)) {
        walkAt = step.at;
        return true;
      }
      at = step.at;
    }
    return false;
  }

  // EVERY BOX THAT TAKES FOCUS IS A STOP, except the one a landing is focusing - and except a box that lives inside a
  // turn the reader did not start (queue row 1624): the turn head's chip names its origin, `stopOf` carries it, and a
  // non-human origin never enters the ledger, so no press of Ctrl+P can land in a worker turn's own box and the
  // hundred stops stay the reader's. Capture phase, so a handler that stops focusin on its way up cannot hide a stop
  // from the ledger.
  document.addEventListener(
    "focusin",
    (e) => {
      if (!focusHistory) return;
      const box = textBoxOf(e.target);
      if (!box) return;
      const stop = stopOf(box);
      if (!stop || !focusHistory.isHumanOrigin(stop.origin)) return;
      if (landingKey && stop.key === landingKey) {
        landingKey = "";
        return;
      }
      // A fresh focus is the moment this page can afford to ask which of the stored stops have BECOME a turn's box.
      pruneFocusLedger();
      focusStops = focusHistory.write(focusStorage(), focusHistory.record(focusStops, stop));
      walkAt = 0;
    },
    true,
  );

  // ---- keys ------------------------------------------------------------------------------------

  window.addEventListener("keydown", (e) => {
    // Ctrl+Shift+Q is the Hot Agent search's key, beside Ctrl+Q and deliberately SHIFTED: the branch below refuses
    // every shifted press, so one press cannot be answered by both bars. It opens the panel when it is closed (the
    // bar lives in its header) and lands in the Hot Agent box with its text selected, so a typed filter replaces the
    // last one. Unlike Ctrl+Q it is honoured from a composer: the chord is explicit - nobody types it by accident -
    // and the popover never touches the reply's text.
    if (!e.repeat && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && (e.key === "q" || e.key === "Q" || e.code === "KeyQ")) {
      // A hidden Hot Agent search button owns no chord: the switch is the same one the paint and the Settings row read.
      if (!headerButtonOn("ha-search-open")) return;
      e.preventDefault();
      e.stopPropagation();
      openHotSearch();
      return;
    }
    // Ctrl+Shift+S is the Skills tab's key: from anywhere in the panel it opens Settings (or switches it to Skills
    // when the window is on another tab) and puts the caret in the tab's own search bar. Matched on the key AND the
    // code so a layout that reports either one still answers, and `!e.repeat` so a held chord lands one bar. The
    // default is refused for the whole chord: without that the browser's own Save-As opens on top of the panel.
    // A caret in an input, textarea or contenteditable is the reader WRITING - a capital S in a composer must never
    // tab-jump - so the chord is swallowed there and does nothing else, exactly as it does nowhere else in that case.
    if (!e.repeat && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && (e.key === "s" || e.key === "S" || e.code === "KeyS")) {
      e.preventDefault();
      if (inTextField(e.target) || inTextField(document.activeElement)) return;
      const open = window.__openSkillsSearch;
      if (typeof open === "function") open();
      return;
    }
    // Ctrl+Q is the search box's own key: pressed anywhere in the open panel - a card's reply box, a textarea, the
    // board's prompt field - the caret lands in the box with the text it already holds SELECTED, so the first
    // character typed replaces the last filter. NO HOST IS REFUSED (row 1602): the chord is explicit, it types no
    // character of its own, so nothing the reader is writing is eaten and a search you cannot reach from the field
    // you are writing in is a search you do not use. It is reported handled (preventDefault) rather than merely
    // acted on - no browser default may also fire - and Ctrl+Shift+S keeps its own text-field refusal above.
    if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (e.key === "q" || e.key === "Q" || e.code === "KeyQ")) {
      const panel = as$("assistant");
      if (!panel || panel.hidden) return;
      if (!focusSearch()) return;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // Ctrl+B IS THE BUG TRACKER'S KEY (queue rows 1763 and 1774). A press opens the global Bugs page with the caret
    // already in that page's text box, so one chord and a word narrows every project's list. IT IS ANSWERED FROM A
    // SINGLE-LINE FIELD TOO, and from a select: a text, search, number, password, url or email input holds a value the
    // page does not clear, and a caret there is not a draft the reader loses. THE REFUSAL IS TWO HOSTS AND NO OTHERS -
    // a textarea and a contenteditable, where a draft lives that opening a page can destroy - so the rule the older
    // comment asserted (every field is writing) is overruled, and the reader who is writing in a composer or a prompt
    // keeps that chord to the field. The default is taken BEFORE either test, refused or not: the browser's own Ctrl+B
    // is the bookmarks bar and it must never open on top of a press this panel has answered. `!e.repeat` is Ctrl+P's
    // guard: a held key lands one page, and a second discrete press only puts the caret back in the box, leaving what
    // it holds. No modifiers beyond Ctrl, so Ctrl+Shift+B stays the browser's own.
    if (!e.repeat && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === "b" || e.key === "B" || e.code === "KeyB")) {
      e.preventDefault();
      if (inDraftHost(e.target) || inDraftHost(document.activeElement)) return;
      // The page's own door, reached the way public/board/bugs.js reaches `openBugPage`: a page whose script did not
      // load must leave the chord doing nothing rather than throwing inside the panel's keydown.
      if (typeof openBugPageToSearch === "function") openBugPageToSearch();
      return;
    }
    // CTRL+U IS THE INITIATIVES SEARCH'S KEY (queue row 1743: it moved one key to the left off Ctrl+I, which inside a
    // composer is italic, and the reader wanted that italic kept). It is answered from EVERY SINGLE-LINE HOST - a
    // text, search, number, password, url or email input, a select, and the rail's own search box - and from a cold
    // press, because a value held in a field is not a draft that opening the Initiatives tab can lose. THE REFUSAL IS
    // THE TWO HOSTS inDraftHost NAMES AND NO OTHERS: a textarea and a contenteditable, where the reader can be holding
    // the only copy of words (the card's reply box and the board's prompt are exactly that), so the chord is swallowed
    // there and nothing opens, the text is untouched and the caret never leaves. THE DEFAULT IS TAKEN BEFORE EITHER
    // TEST, refused or not: at page level Ctrl+U is the browser's View Source and inside a contenteditable it is
    // underline, and neither may fire over a press this panel has answered. `!e.repeat` is Ctrl+B's guard, and the
    // modifiers are exact, so Ctrl+Shift+U stays the browser's own.
    if (!e.repeat && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === "u" || e.key === "U" || e.code === "KeyU")) {
      e.preventDefault();
      if (inDraftHost(e.target) || inDraftHost(document.activeElement)) return;
      openInitiativeFind();
      return;
    }
    // Ctrl+P and Ctrl+Shift+P ARE THE FOCUS WALK'S (queue row 1606), and they OVERRIDE the browser's print dialog:
    // both are refused for the default and reported handled, so no print preview can open on top of a press that
    // moved the caret. Ctrl+P walks one stop FURTHER BACK through the ledger, Ctrl+Shift+P walks forward toward the
    // head, and both wrap (public/core/focus-history.js). The modifiers are exact and the shift is the direction. A
    // HELD key lands one stop - `!e.repeat`, the same guard Ctrl+Shift+Q carries - because "repeated Ctrl+P" is the
    // reader pressing again, not the keyboard autorepeating a walk across twenty boxes. Matched on the key AND the
    // code so a layout that reports either one still answers.
    if (!e.repeat && e.ctrlKey && !e.altKey && !e.metaKey && (e.key === "p" || e.key === "P" || e.code === "KeyP")) {
      e.preventDefault();
      e.stopPropagation();
      walkFocus(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.ctrlKey && e.shiftKey && !e.altKey && (e.key === "A" || e.key === "a")) {
      // The Assistant entry is hidden: neither of its chords may open the float it no longer draws.
      if (!headerButtonOn("btn-assistant")) return;
      e.preventDefault();
      toggleAssistant();
      return;
    }
    // Alt+Shift+A throws the aggressive switch — the second assistant key, beside the one that opens the float.
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === "A" || e.key === "a")) {
      e.preventDefault();
      setAggressiveMode(!assistantStateHome().assistant?.aggressive?.on);
      return;
    }
    // A bare letter "A" opens it too — and only a bare one: any modifier disqualifies it (Ctrl+A stays
    // select-all, Shift+A is a capital, Alt/Meta keys belong to the desktop), and a keystroke aimed at a field
    // belongs to the field, whether the caret is in one now or has landed there by a repaint.
    if (
      !e.repeat &&
      (e.key === "a" || e.key === "A") &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey &&
      !inTextField(e.target) &&
      !inTextField(document.activeElement)
    ) {
      // Same switch as the button: a hidden Assistant entry does not answer a bare A either.
      if (!headerButtonOn("btn-assistant")) return;
      e.preventDefault();
      toggleAssistant(true);
      return;
    }
    if (e.key !== "Escape") return;
    const el = as$("assistant");
    if (!el || el.hidden) return;
    // Esc closes the rail only when the caret is in it: a reader dismissing something on the board, or a model
    // popup, must not lose the panel.
    if (document.activeElement && el.contains(document.activeElement)) {
      e.preventDefault();
      toggleAssistant(false);
    }
  });

  // ---- boot ------------------------------------------------------------------------------------

  // The Bridge tab's own clock. Only while that tab is on screen and the caret is not in its policy box: the process,
  // the room and the gateway are not in the board's SSE events, so this is the one pane that has to ask. `loadBridge`
  // keeps its own 15 s guard, so a repaint that lands here between ticks costs nothing.
  const pollBridgeIfVisible = () => {
    if (document.hidden) return;
    if (!assistantStateHome().assistantOpen) return;
    if (assistantStateHome().assistantView?.assistant !== "bridge") return;
    if (typingInside("#as-bridge")) return;
    void loadBridge();
  };
  setInterval(pollBridgeIfVisible, BRIDGE_POLL_MS);
  document.addEventListener("visibilitychange", pollBridgeIfVisible);

  // app.js's boot fills state from the first snapshot and connects the stream; this restores the frame in the
  // same breath, so a reload opens on the panel the reader left open — in the mode that assistant's file asked for.
  (function restoreFrame() {
    const el = as$("assistant");
    if (!el) return;
    el.hidden = !assistantStateHome().assistantOpen;
    as$("btn-assistant")?.classList.toggle("is-on", assistantStateHome().assistantOpen);
    applyFrame(true);
    paintAssistantButton();
    paintAggressive();
    // The header's search box: one listener set for the life of the page. Wired before the first render so a
    // restored frame that is already open can be typed into at once.
    wireSearch();
    // ...and the Hot Agent bar beside it, on the same one-listener-per-page rule: both mounts are idempotent (each
    // keeps its own module instance), and restoreFrame runs once.
    wireHotSearch();
    // The Initiatives tab's one listener set, wired before the first render for the same reason: a restored frame can
    // open straight onto it, and a card painted before its listener exists is a card whose buttons do nothing.
    wireInitiativesPane();
    // The press sentence's answer (row 1001): the lane sends it, the pane repaints from the server's read.
    wireWaveOpenNotice();
    // The Links tab's listener set, on the same rule: the pane can be the restored frame's first paint.
    wireLinksPane();
    if (assistantStateHome().assistantOpen) renderAssistant();
  })();

  // app.js calls these: applyAssistant from the snapshot, the SSE event and after a reply; the chat renderer
  // when a job event arrives for a card that does not exist yet (the float may never have been opened).
  window.applyAssistant = applyAssistant;
  // app.js hands the THREAD that changed; the renderer wants the session it belongs to.
  window.__assistantRenderChat = (thread) => {
    const rec = sessionRecords().find((x) => x.threadId === thread);
    renderAssistantChat(rec ? rec.id : activeSessionId());
  };
  window.__assistantToggle = toggleAssistant;
  // The chart's initiative chip (public/app.js delegates its press): the float on the Initiatives tab, that
  // initiative's card unfolded, scrolled to and flashed once. Nothing is written to the store and no question is
  // asked - the press only moves the reader to what is already there.
  window.__assistantOpenInitiative = openInitiativeCard;
  // Ctrl+U's half (public/assistant.js's own keydown answers the chord): the float raised, the ACTIVE Initiatives
  // list on screen and the caret in its search box with the text selected. This file owns the pane, so the press and
  // the chart's chip reach it through the same one record of where the float is.
  window.__assistantFocusInitiativeFind = openInitiativeFind;
  // The chart's owner column chip: app.js hands the four fields it drew on the chip (the assistant, the project, the
  // worktree, the branch) and this opens that assistant's Chat with "Regarding <project> <worktree> <branch>: " in the
  // box, the caret at the end and the box focused. Nothing is sent.
  window.__assistantRegarding = openRegarding;
  // The wave lane's bar and its owner chip (public/core/waves-lane.js, row 291): the bar opens a task in its owning
  // assistant's queue (the same path a `#405` anchor takes, and the address survives a reload), and the chip asks that
  // assistant about the task with the sentence already typed. Neither sends anything.
  window.__assistantTaskRef = openTaskRef;
  window.__assistantQuestionAbout = openQuestionAbout;
  // The Links tab's M badge (row 886): the assistant that owns a link's task, its Chat on screen, and the reader's
  // sentence about the link and the task already in the composer's draft. Nothing is sent.
  window.__assistantLinkQuestion = openLinkQuestion;
  // The task id in the transcript: app.js's renderer asks this for the assistant that owns an id while the console is
  // being built (public/render-jobs.js -> core/console-markdown.js). null means no one owner, and the words stay plain.
  window.__assistantTaskLink = taskOwnerOf;
  // Settings → General's frame picker: the setting is the panel's, the painter is here, so app.js calls this after
  // the save (and public/settings.js `applySettings` after any settings change from any tab). `applyFrame()` is
  // idempotent — an unchanged mode returns before it measures anything — so calling it on every settings event is
  // free, and a changed one re-frames the open pane with no reload.
  window.__assistantFrame = () => applyFrame();
  // app.js's HUMAN rotation: the thread an assistant's question lives on -> that assistant's Chat, on screen.
  window.__assistantShowThread = showAssistantThread;
  // The task pipeline window's opener, for the ONE surface outside this rail that lists queue tasks: Settings > Bundles.
  // Its task rows press into this same window rather than growing a second assignment form, so a task is put on a
  // pipeline from the catalogue this window already reads, through the same queue write and the same stamp.
  window.__openTaskPipelineWindow = openTaskPipelineWindow;
  // The task pipeline window's one press, its keys and its clock. Wired once at boot: the dialog lives outside the rail
  // and survives every repaint of the queue pane, so nothing here is per-row.
  pipeWindowWire();
})();
