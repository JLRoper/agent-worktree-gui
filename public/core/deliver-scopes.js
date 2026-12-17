// core/deliver-scopes.js - ONE deliverables list, narrowed to a SCOPE: the board, a session, a task, a wave.
//
// WHY THIS FILE EXISTS. The header's DELIVERABLES list answers "everything this panel was handed". A card's files
// and links popups answer "what THIS conversation was handed" (public/core/card-deliverables.js), and a wave's task
// line needs a third narrowing: "what THIS task was handed", with a wave head aggregating its tasks. Three readers of
// one store must not grow three lists, three openers and three removers, so the narrowing, the rows, the open, the
// remove and the seen marks live here once and every surface draws them.
//
// THE SCOPE IS A STRING, and it is the only thing a button carries:
//
//   board                  every row (the header list's own scope)
//   session:<thread>       the rows a conversation handed back
//   task:<assistant>#<row> the rows one queue row handed back. ASSISTANT-QUALIFIED on purpose: two assistants both
//                          own an #879, and a bare number would merge two pieces of work.
//   wave:<id>              the union of its members' task keys, carried beside the button as data-deliver-tasks. The
//                          union of KEYS, not threads, is what makes the aggregate follow a task across re-cuts.
//
// WHAT EVERY CONTROL IS AND IS NOT. The button is one quiet word, "deliverables", drawn on every task line of a wave
// and once at the wave head. It carries NO COUNT: a number on a row that appears and disappears as work lands is a
// number the reader learns to ignore, and a wave head that counted its tasks would be a second ledger beside the
// list. It is present when the task has nothing yet (dashed, dimmed), so it never blinks in and out, and it GLOWS
// when a row arrived after the reader last opened that scope. Every scope keeps its own seen mark in the store
// (lib/deliverables.js `markSeen(seq, {scope})`), so opening a task cannot clear the wave head, and opening the board
// cannot clear either.
//
// THE ROW IS THE HEADER LIST'S ROW. A delivered row draws the same pieces the header's list draws - kind glyph, the
// title as the one Open control, the last path segments or the url's host+path, and the agent plus the age - and adds
// the two controls that belong to a narrowed list: copy the target, and remove the row (the list forgets it; the file
// stays on disk). A card's popup uses this renderer for its delivered rows so the popup is a MINI COPY of the list,
// with the recorded write_file artifacts kept only as the old fallback for a conversation with no DELIVER line.
//
// THE FRAME IS THE READER'S, FOR THE SESSION. The popup is placed under its chip the first time it opens and then
// belongs to the hand: the head drags it and the bottom-right corner resizes it, both clamped so no part of it can
// leave the screen. The rectangle is LAYOUT px in module state (`FRAME`), never localStorage - this is a session
// place, not a stored one - and every structural repaint puts it back, so a delivery landing cannot snap the list
// back under its chip while the reader is reading it.
//
// THE CORNER IS CONSOLE-GRIP'S BAND, on two axes. public/core/console-grip.js already owns the one arithmetic a
// resize needs: `band()` answers one floor and one room from a frozen edge and a far edge, and `limit()` holds every
// move and the release to that same number. Its arithmetic never mentions "height", so the popup asks it twice -
// once with the frozen TOP edge and the window's height, once with the frozen LEFT edge and its width - and shares
// `limit` for both. The module keeps a one-line fallback for a node test that loads it without the console, and
// nothing else restates the rule.
//
// THE SEARCH IS THE LINKS TAB'S MATCHER. public/core/link-search.js owns the wildcard rule (`*` is any run of
// characters, everything else is literal, case-insensitive). A row matches when its NAME (the delivered title or
// the path's tail), its TITLE or its TARGET matches; the count beside the box is a RESULT count, the one number this
// panel writes, and the x clears the query.
//
// PUBLISHED AS `globalThis.wtDeliverScopes`, loaded by public/index.html after the list's own scripts and before
// public/app.js. Nothing here runs at load: the installer is called by the page's own wiring, and the pure half
// (`scopeOf`, `rowsFor`, `unseenFor`, `chipHtml`, `rowHtml`, `panelHtml`, `clampFrame`, `frameAfterDrag`,
// `frameAfterResize`, `searchRows`, `countLine`) is what the node tests drive.
(function (root) {
  "use strict";

  const BOARD = "board";
  const CHIP_LABEL = "deliverables";
  const PANEL_ID = "ds-pop";
  const STYLE_ID = "wt-deliver-scopes-css";
  const TASK_KEY_RE = /^[^\s#]+#\d+$/;
  const LINK = "link";
  const GLYPH = { link: "\u{1F517}", image: "\u{1F5BC}", file: "\u{1F4C4}" };

  // The frame's own numbers, in LAYOUT px. GAP is the pixels kept between the popup and the screen on every side, the
  // same 8px console-grip keeps under its corner. The floor is what a list can still read at; the ceiling is not a
  // constant, it is the room the window has under the frozen edge (frameBands, which asks console-grip's band).
  const GAP = 8;
  const MIN_W = 280;
  const MIN_H = 160;
  const DRAG_SLOP = 3;

  // The last read the page made, and the seen marks that read carried. One copy for every surface: a chip drawn from
  // this state and a panel drawn from it cannot disagree, and a delivery repaints all of them from one publish.
  const LIST = { entries: [], marks: {} };
  // The scope whose panel is open (an object from `scopeOf`), and the seq whose row is asking "remove this?".
  let OPEN = null;
  let PENDING = null;
  let BOUND = false;
  // The panel's frame, in LAYOUT px. `left` null means the reader has not placed it this session yet, so the open puts
  // it under its chip; `sized` says the reader chose a width and height (a plain drag must not pin a height the list
  // would then grow out of), and `moved` says the place is the reader's, so a later open does not move it back.
  const FRAME = { left: null, top: null, w: null, h: null, sized: false, moved: false };
  // The search box's query, kept in module state so every repaint (a delivery landing, a row removed) draws the same
  // narrowing and never takes the caret with it. It is cleared when the panel closes.
  let QUERY = "";
  // The scope key the panel's STRUCTURE was last built for. A repaint of the same scope updates the body and the
  // count only, which is what keeps the search input (and the caret in it) alive.
  let PAINTED = "";
  // The live gesture: one press, one move, one release, exactly as console-grip's corner has it.
  let GESTURE = null;

  function defaultEsc(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  const clean = (value) => String(value ?? "").trim();
  const slash = (value) => clean(value).replace(/\\/g, "/");
  const kindOf = (kind) => (kind === LINK ? LINK : kind === "image" ? "image" : "file");
  const labelOf = (row) => {
    // A card's merged row carries the delivered title as `label` (the merge's own field); a store row carries it as
    // `title`. Either is the row's name, and a row with neither falls back to its target.
    const title = clean(row && (row.label || row.title));
    if (title) return title;
    const target = String((row && row.target) || "");
    if (row && row.kind === LINK) return target.replace(/^https?:\/\//i, "");
    return tailOf(target, 1);
  };
  // The last `n` path segments, which is what a row can afford to show beside its title; a url is drawn by host and
  // path instead (`linkLabel`). The whole target stays on the row's title.
  function tailOf(target, n = 3) {
    const parts = slash(target).split("/").filter(Boolean);
    if (!parts.length) return String(target || "");
    return parts.slice(-n).join("/");
  }
  function linkLabel(target) {
    try {
      const u = new URL(String(target));
      return `${u.host}${u.pathname === "/" ? "" : u.pathname}${u.search}${u.hash}`;
    } catch {
      return String(target || "");
    }
  }
  const millisAt = (at) => {
    if (typeof at === "number" && Number.isFinite(at)) return at;
    const parsed = Date.parse(String(at || ""));
    return Number.isFinite(parsed) ? parsed : 0;
  };

  // ---- the META line: what the row IS, beside its name -----------------------------------------------------------
  // A row's name is not enough to find one delivered report among two hundred. The reader looking for the report a
  // task handed back knows three facts about it that the title does not carry: the project and task it belongs to,
  // the conversation that delivered it, and how big it is. All three were recorded at harvest (lib/deliverables.js
  // `record`) and none of them was drawn, so a row said `agent · project` and left the task and the thread to a
  // tooltip. This is that line, written ONCE here because the header list's row and every narrowed list's row are the
  // same row (public/board/deliver-rows.js asks for it by name).
  //
  // EVERY FIELD IS OPTIONAL AND A MISSING ONE PRINTS NOTHING. A card's merged artifact row has no task, no thread and
  // no bytes (it was a write_file, not a delivery), and a delivery made before `task` existed has none either: the
  // line then reads exactly as it always did rather than growing a run of separators.
  function sizeText(bytes) {
    // `Number(null)` is 0 and `Number("")` is 0, so a row that has no size at all (an artifact row, a delivery made
    // before the field existed) must be refused BEFORE the cast: "0 B" would be a fact about a file nobody measured.
    if (bytes === null || bytes === undefined || bytes === "") return "";
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return "";
    if (n < 1024) return `${Math.round(n)} B`;
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  // A thread is long (`wtgui-read-row-1110-in-assistant-2-113ee5`) and the row is one line. The HEAD is what tells two
  // runs of one task apart - the tail is a random suffix - so the head is kept and the whole thread rides on the
  // meta span's title, where a row can afford the length.
  function threadText(thread) {
    const id = clean(thread);
    return id.length > 30 ? `${id.slice(0, 29)}\u2026` : id;
  }

  /** The row's meta line, raw (every caller escapes it): the agent, the project, the task, the thread, the size. */
  function metaText(row) {
    return [
      clean(row && row.agent),
      clean(row && row.project),
      clean(row && row.task),
      threadText(row && row.thread),
      sizeText(row && row.bytes),
    ]
      .filter(Boolean)
      .join(" \u00b7 ");
  }
  // "3m ago" - the same unit and wording the header list's rows carry (`fmtAgo` there, written here so the pure half
  // has no page dependency and the node tests can read it).
  function agoText(at, now = Date.now()) {
    const ms = millisAt(at);
    if (!ms) return "";
    const sec = Math.max(0, Math.round((now - ms) / 1000));
    if (sec < 45) return "just now";
    if (sec < 3600) return `${Math.max(1, Math.round(sec / 60))}m ago`;
    if (sec < 86400) return `${Math.round(sec / 3600)}h ago`;
    if (sec < 86400 * 30) return `${Math.round(sec / 86400)}d ago`;
    return new Date(ms).toLocaleDateString();
  }

  // ---- the scopes -----------------------------------------------------------------------------------------------------
  function taskKey(assistantId, rowId) {
    const who = clean(assistantId);
    const id = Number(rowId);
    if (!who || !Number.isInteger(id) || id <= 0) return null;
    const key = `${who}#${id}`;
    return TASK_KEY_RE.test(key) ? key : null;
  }

  function sessionScope(thread) {
    const id = clean(thread);
    return id ? `session:${id}` : null;
  }
  function taskScope(key) {
    const id = clean(key);
    return TASK_KEY_RE.test(id) ? `task:${id}` : null;
  }
  function waveScope(waveId) {
    const id = clean(waveId);
    return id ? `wave:${id}` : null;
  }

  /**
   * A scope string (plus the wave's task keys, which ride beside the button) as the object the filters take. `board`
   * is its own kind; an unknown or empty string is null, and a caller that gets null draws nothing rather than a
   * control that cannot answer.
   */
  function scopeOf(text, tasksCsv = "") {
    const raw = clean(text);
    if (!raw) return null;
    if (raw === BOARD) return { kind: BOARD, key: BOARD, id: "" };
    const at = raw.indexOf(":");
    if (at < 0) return null;
    const kind = raw.slice(0, at);
    const id = clean(raw.slice(at + 1));
    if (!id) return null;
    if (kind === "session") return { kind, key: raw, id };
    if (kind === "task") return TASK_KEY_RE.test(id) ? { kind, key: raw, id } : null;
    if (kind === "wave") {
      const tasks = clean(tasksCsv)
        .split(",")
        .map((t) => clean(t))
        .filter((t) => TASK_KEY_RE.test(t));
      return { kind, key: raw, id, tasks };
    }
    return null;
  }

  /** Is this row in the scope? A task matches its EXACT key, so another assistant's row with the same number never. */
  function inScope(row, scope) {
    if (!row || !scope) return false;
    if (scope.kind === BOARD) return true;
    if (scope.kind === "session") return clean(row.thread) === scope.id;
    if (scope.kind === "task") return clean(row.task) === scope.id;
    if (scope.kind === "wave") {
      const task = clean(row.task);
      return Boolean(task) && scope.tasks.includes(task);
    }
    return false;
  }

  /** The rows a scope draws, newest first - the store's own order, so a narrowed list reads like the header's. */
  function rowsFor(entries, scope) {
    if (!scope) return [];
    return (entries || [])
      .filter((row) => row && row.target && inScope(row, scope))
      .slice()
      .sort((a, b) => millisAt(b.at) - millisAt(a.at) || Number(b.seq) - Number(a.seq));
  }

  /** The mark a scope has been seen up to. The board's mark is published from the store's own `seenSeq`. */
  function seenSeqFor(scope, marks) {
    if (!scope) return 0;
    const mark = (marks || {})[scope.key];
    return Number.isInteger(Number(mark && mark.seq)) && Number(mark.seq) > 0 ? Number(mark.seq) : 0;
  }

  /** How many rows in the scope arrived after its mark. A boolean would do; a number lets a test read the rule. */
  function unseenFor(entries, scope, marks) {
    const floor = seenSeqFor(scope, marks);
    return rowsFor(entries, scope).reduce((n, row) => n + (Number(row.seq) > floor ? 1 : 0), 0);
  }

  // ---- the frame: one rectangle in LAYOUT px, and the arithmetic its two gestures share ---------------------------
  const num = (value, fallback = 0) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };

  /**
   * The room one axis has, and the floor it keeps. console-grip's `band()` is axis-agnostic - its `top` is the frozen
   * edge and its `viewport` the far edge - so the popup asks the SAME function twice rather than restating the one
   * band: once for the height (frozen top, window height) and once for the width (frozen left, window width). Both
   * arguments are layout px and z is 1 here, because the gesture has already divided the rect by the page zoom.
   *
   * THE FLOOR IS ASKED FOR SEPARATELY. `band()` raises its room to the floor (the console may not be shorter than the
   * sheet's minimum, whatever the pane), but this popup's ceiling is the SCREEN and the row says so: the corner must
   * not pass the window even when the floor would. So the room is read with floor 0 - the true distance to the far
   * edge - and the floor rides beside it; limitFrame is where the two meet, and the room wins that meeting.
   */
  function frameBand(edge, far, floor) {
    const top = Math.max(0, Math.round(num(edge)));
    const grip = root.wtConsoleGrip;
    if (grip && typeof grip.band === "function") {
      const bounds = grip.band({ top, z: 1, floor: 0, paneBottom: null, viewport: far, gap: GAP });
      return { ...bounds, min: floor, room: Math.max(1, Math.round(num(bounds.room))) };
    }
    const room = Math.max(1, Math.round(num(far) - top - GAP));
    return { min: floor, room, edge: "viewport", paneRoom: null, viewRoom: room };
  }

  /** The floor and the room the popup's corner has, per axis, from the frame it is growing away from. */
  function frameBands(frame, view) {
    const x = Math.max(0, Math.round(num(frame && frame.x)));
    const y = Math.max(0, Math.round(num(frame && frame.y)));
    return {
      w: frameBand(x, num(view && view.vw), MIN_W),
      h: frameBand(y, num(view && view.vh), MIN_H),
    };
  }

  /**
   * The one limit, per axis: console-grip's own `limit` when the page has it, and a one-line restatement of the same
   * rule for a node test that loads this file alone. The floor is capped by the room, so a window shorter than the
   * floor answers with the window: the ceiling is what cannot be passed, and a box that kept a 160px floor in a 120px
   * window would hang off the screen the clamp exists to hold.
   */
  function limitFrame(want, band) {
    const room = Math.max(1, Math.round(num(band && band.room, 1)));
    const floor = Math.max(0, Math.round(num(band && band.min)));
    const lo = Math.min(floor, room);
    const grip = root.wtConsoleGrip;
    if (grip && typeof grip.limit === "function") return grip.limit(want, lo, room);
    return Math.max(lo, Math.min(room, Math.round(num(want, lo))));
  }

  /**
   * A rectangle of layout px, clamped: the size first (the floor, then the room this window has on each side), then
   * the position, so a box that no longer fits is SHRUNK into the window instead of hanging off an edge. This is the
   * drag's rule as well as the open's: a page zoom can make the popup wider than the reader's screen, and dragging it
   * must not also resize it, so the size is only ever reduced by the room, never grown.
   *
   * `grow: false` is the UNSIZED box's rule, and the drag's. The sheet draws a list exactly as tall as its rows (148px
   * for one row), and the 160px floor is a number a RESIZE may not go under - not a height the drawn box has. Forcing
   * the floor into a drag's arithmetic made the clamp stop the box 12px short of the bottom edge and left the drawn
   * foot above the margin the reader could see. So a caller that knows the size is the sheet's passes grow:false and
   * only the room may touch it.
   */
  function clampFrame(rect, view, options = {}) {
    const grow = options.grow !== false;
    const vw = Math.max(1, Math.round(num(view && view.vw, 1)));
    const vh = Math.max(1, Math.round(num(view && view.vh, 1)));
    const roomW = Math.max(1, vw - GAP * 2);
    const roomH = Math.max(1, vh - GAP * 2);
    const wRaw = Math.max(1, Math.round(num(rect && rect.w, MIN_W)));
    const hRaw = Math.max(1, Math.round(num(rect && rect.h, MIN_H)));
    const w = Math.min(grow ? Math.max(MIN_W, wRaw) : wRaw, roomW);
    const h = Math.min(grow ? Math.max(MIN_H, hRaw) : hRaw, roomH);
    const x = Math.min(Math.max(Math.round(num(rect && rect.x)), GAP), Math.max(GAP, vw - w - GAP));
    const y = Math.min(Math.max(Math.round(num(rect && rect.y)), GAP), Math.max(GAP, vh - h - GAP));
    return { x, y, w, h };
  }

  /** The frame a head drag asks for: the press's rectangle moved by the pointer, its size untouched. */
  function frameAfterDrag(start, dx, dy, view) {
    const base = clampFrame(start, view, { grow: false });
    return clampFrame({ x: base.x + num(dx), y: base.y + num(dy), w: base.w, h: base.h }, view, { grow: false });
  }

  /**
   * The frame a corner drag asks for. The press freezes the TOP-LEFT edge and the floor and room are read once, from
   * that edge (frameBands); every move is the pointer's travel from the pressed rectangle through limitFrame, never an
   * accumulation from the last move, so a hand that comes back takes the corner back with it and a move that passed a
   * limit draws exactly what the release will keep.
   */
  function frameAfterResize(start, dx, dy, view) {
    // THE PRESS'S SIZE IS THE SHEET'S, NOT THE FLOOR'S. An untouched list is exactly as tall as its rows (148px for
    // one), and growing that measurement to the 160px floor here moved the TOP edge up to keep the box on the screen:
    // the corner then jumped the moment the reader took it. The floor belongs to the WANTED size below, and the final
    // clamp is position only, because limitFrame has already kept the size inside the room.
    const base = clampFrame(start, view, { grow: false });
    const bands = frameBands(base, view);
    const w = limitFrame(base.w + num(dx), bands.w);
    const h = limitFrame(base.h + num(dy), bands.h);
    return clampFrame({ x: base.x, y: base.y, w, h }, view, { grow: false });
  }

  // ---- the search: a LIST of terms, every one required, each one a wildcard ------------------------------------
  /**
   * The compiled terms, from public/core/link-search.js (so a quoted phrase keeps its space and a star-only term
   * is dropped), each recompiled case-insensitively because a row's text is NOT lowercased here. `*` spans any run
   * inside a term; everything else is literal. A query of no terms narrows nothing.
   */
  function searchTerms(query) {
    const api = root.wtLinkSearch;
    if (api && typeof api.patternsFor === "function") return api.patternsFor(query);
    // The fallback is that module's rule in one line, for a node test that loads this file alone. `[^]` is any
    // character (a newline included), so the join needs no backslash.
    const SPECIAL = ".*+?^${}()|[]\\";
    const escape = (s) => Array.from(String(s), (ch) => (SPECIAL.includes(ch) ? "\\" + ch : ch)).join("");
    const seen = new Set();
    const out = [];
    for (const word of String(query == null ? "" : query).trim().split(/\s+/)) {
      const term = word.trim();
      if (!term || /^\*+$/.test(term)) continue;
      const key = term.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(new RegExp(term.split("*").map(escape).join("[^]*"), "i"));
    }
    return out;
  }

  /**
   * The query as ONE pattern, kept for a caller that wants the whole query at once. A space is NOT an AND in this
   * form; the list itself uses `searchTerms`, so its rows, its count and its empty sentence share one predicate.
   */
  function searchPattern(query) {
    const api = root.wtLinkSearch;
    if (api && typeof api.patternFor === "function") return api.patternFor(query);
    const raw = String(query == null ? "" : query).trim();
    if (!raw) return null;
    const SPECIAL = ".*+?^${}()|[]\\";
    const escape = (s) => Array.from(String(s), (ch) => (SPECIAL.includes(ch) ? "\\" + ch : ch)).join("");
    return new RegExp(raw.split("*").map(escape).join("[^]*"), "i");
  }

  // The three fields the reader can find a row by: its NAME (the delivered title, or the path's tail), its TITLE and
  // its TARGET. The agent and the project are deliberately not among them: a search for "assistant-3" would draw
  // every row that run ever handed back, which is not a narrowing of this list.
  function searchFields(row) {
    return [labelOf(row), clean(row && row.title), String((row && row.target) || "")];
  }

  /** Does ONE term match the row? Any of its three fields is enough. */
  function termMatches(row, re) {
    return searchFields(row).some((text) => re.test(String(text == null ? "" : text)));
  }

  /**
   * A row matches when EVERY term does, each anywhere in any field: `wave delete` needs both words, in either order,
   * and two words can only match FEWER rows than one. A RegExp handed in is one term (the old single-pattern call).
   */
  function rowMatchesQuery(row, query) {
    const terms = Array.isArray(query) ? query : query instanceof RegExp ? [query] : searchTerms(query);
    if (!terms.length) return true;
    if (!row || typeof row !== "object") return false;
    return terms.every((re) => termMatches(row, re));
  }

  /** The rows a query leaves, in the order they came in. No query (or a query of `*`) leaves every row. */
  function searchRows(rows, query) {
    const list = Array.isArray(rows) ? rows : [];
    const terms = query instanceof RegExp ? [query] : Array.isArray(query) ? query : searchTerms(query);
    if (!terms.length) return list.slice();
    return list.filter((row) => rowMatchesQuery(row, terms));
  }
  /** The result count beside the box: "3 of 12 rows" while the search narrows, "12 rows" at rest. */
  function countLine(shown, total, narrowed) {
    const n = Math.max(0, Math.round(num(shown)));
    const all = Math.max(0, Math.round(num(total)));
    if (narrowed) return `${n} of ${all} row${all === 1 ? "" : "s"}`;
    return `${all} row${all === 1 ? "" : "s"}`;
  }

  /** The rows and the count a query draws, from the published list or a caller's own state. */
  function countFor(scope, state = null, query = "") {
    const entries = state && Array.isArray(state.entries) ? state.entries : LIST.entries;
    const rows = rowsFor(entries, scope);
    const shown = searchRows(rows, query);
    return countLine(shown.length, rows.length, Boolean(String(query == null ? "" : query).trim()));
  }

  // ---- the chip -------------------------------------------------------------------------------------------------------
  function chipTitle(scope, empty, unseen) {
    const where =
      scope.kind === "wave"
        ? "this wave"
        : scope.kind === "task"
          ? "this task"
          : scope.kind === "session"
            ? "this conversation"
            : "this panel";
    if (empty) return `nothing delivered for ${where} yet - the button stays here, quiet, so it does not appear and disappear as work lands`;
    if (unseen > 0) return `something was delivered for ${where} since you last opened this - open the list`;
    return `the deliverables ${where} handed back - open the list`;
  }

  /**
   * ONE button, no count. `scopeText` is the scope string the drawer already has (a task line knows its owner and id,
   * the wave head knows its id and its members' keys); the rows and the glow come from the published state unless a
   * caller passes its own (`{entries, marks, tasks}`), which is how the tests drive it.
   */
  function chipHtml(scopeText, esc = defaultEsc, state = null) {
    const scope = scopeOf(scopeText, state && state.tasks ? String(state.tasks) : "");
    if (!scope) return "";
    const entries = state && Array.isArray(state.entries) ? state.entries : LIST.entries;
    const marks = state && state.marks ? state.marks : LIST.marks;
    const rows = rowsFor(entries, scope);
    const unseen = unseenFor(entries, scope, marks);
    const classes = ["chip", "wave-deliver"];
    if (!rows.length) classes.push("is-none");
    if (unseen > 0) classes.push("is-new");
    const title = chipTitle(scope, !rows.length, unseen);
    const tasks = scope.kind === "wave" ? ` data-deliver-tasks="${esc(scope.tasks.join(","))}"` : "";
    return `<button type="button" class="${classes.join(" ")}" data-deliver-scope="${esc(scope.key)}" data-deliver-kind="${esc(scope.kind)}"${tasks} aria-expanded="false" aria-label="${esc(`${CHIP_LABEL} - ${title}`)}" title="${esc(title)}">${esc(CHIP_LABEL)}</button>`;
  }

  /** Is there something new in a scope? The card's two buttons read this to glow without drawing a list. */
  function hasNew(scopeText, tasksCsv = "", state = null) {
    const scope = scopeOf(scopeText, tasksCsv);
    if (!scope) return false;
    const entries = state && Array.isArray(state.entries) ? state.entries : LIST.entries;
    const marks = state && state.marks ? state.marks : LIST.marks;
    return unseenFor(entries, scope, marks) > 0;
  }

  // ---- the rows -------------------------------------------------------------------------------------------------------
  /**
   * One delivered row: the header list's pieces plus copy and remove. `host` picks the hook names, and only the hooks:
   * a card's popup keeps `data-open-deliverable` / `data-deliver-forget` (public/app.js already owns those two
   * presses, including its confirm) and the floating panel uses `data-scope-open` / `data-scope-forget`, so the two
   * surfaces share one look without one stealing the other's events.
   */
  function rowHtml(row, esc = defaultEsc, host = "card") {
    const seq = Number(row && row.seq);
    const kind = kindOf(row && row.kind);
    const target = String((row && row.target) || "");
    const label = labelOf(row);
    const shown = kind === LINK ? linkLabel(target) : tailOf(target, 3);
    // The agent, the project, the task, the thread and the size, from the one meta line every row draws through. The
    // whole thread rides on the span's title: the line keeps its head, and a reader who needs the rest hovers.
    const meta = metaText(row);
    const thread = clean(row && row.thread);
    const metaTitle = thread ? `thread ${thread}${row && row.task ? ` \u00b7 task ${clean(row.task)}` : ""}` : "";
    const age = agoText(row && row.at);
    const gone = row && row.missingAt ? `<span class="dl-gone" title="the file was not there at ${esc(row.missingAt)}">gone</span>` : "";
    const openAttr =
      host === "panel"
        ? `data-scope-open="${esc(seq)}"`
        : kind === LINK
          ? `data-open-deliverable-link="${esc(target)}"`
          : `data-open-deliverable="${esc(seq)}"`;
    const openTitle =
      kind === LINK
        ? `Open - ${target} in a new browser tab`
        : `Open - ${target} in the browser this machine uses for this file`;
    const forgetAttr = host === "panel" ? `data-scope-forget="${esc(seq)}"` : `data-deliver-forget="${esc(seq)}"`;
    return `<div class="ap-row ds-row" data-artifact-key="${esc(target)}" data-scope-seq="${esc(seq)}" data-scope-kind="${esc(kind)}" title="${esc(target)}">
        <span class="ap-kind" title="${esc(kind)}" aria-hidden="true">${GLYPH[kind]}</span>
        <span class="ds-main">
          <button type="button" class="ap-name ds-title${kind === LINK ? " is-url" : ""}" ${openAttr} title="${esc(openTitle)}">${esc(label)}</button>
          <span class="ds-target mono" title="${esc(target)}">${esc(shown)}</span>
          <span class="ds-meta"${metaTitle ? ` title="${esc(metaTitle)}"` : ""}>${esc(meta)}${meta && age ? " \u00b7 " : ""}<span class="ds-age" data-at="${esc((row && row.at) || "")}">${esc(age)}</span></span>
        </span>
        ${gone}
        <button type="button" class="ap-copy mono" data-copy-path="${esc(target)}" title="copy the full ${kind === LINK ? "URL" : "path"}">copy</button>
        <button type="button" class="ap-del" ${forgetAttr} title="remove this from the list - the file stays on disk">\u2715</button>
      </div>`;
  }

  /** The old fallback: a recorded write_file artifact, which has a path but no delivery to forget. */
  function artifactRowHtml(row, esc = defaultEsc) {
    const target = String((row && row.target) || "");
    if (!target) return "";
    const label = clean(row && row.label) || tailOf(target, 1);
    const isUrl = (row && row.kind) === LINK;
    return `<div class="ap-row" data-artifact-key="${esc(target)}">
        <span class="ap-kind" title="${isUrl ? "link" : clean(row && row.kind) === "image" ? "image" : "file"}">${GLYPH[kindOf(row && row.kind)]}</span>
        <button type="button" class="ap-name${isUrl ? " is-url" : ""}" data-open-path="${esc(target)}" title="${esc(target)}">${esc(label)}</button>
        <button type="button" class="ap-copy mono" data-copy-path="${esc(target)}" title="copy the full ${isUrl ? "URL" : "path"}">copy</button>
        <button type="button" class="ap-del" data-del-artifact="${esc(target)}" title="${isUrl ? "remove from this list" : "delete this file from disk"}">\u2715</button>
      </div>`;
  }

  /**
   * The card's popup body: a delivered row is the shared mini row, an artifact row is the old fallback. One row per
   * target, in the order the caller hands them (the card's merge is oldest first, and its head says so).
   */
  function rowsHtml(list, esc = defaultEsc) {
    return (list || [])
      .map((row) => (row && row.source === "deliver" ? rowHtml(row, esc, "card") : artifactRowHtml(row, esc)))
      .join("");
  }

  // ---- the panel ------------------------------------------------------------------------------------------------------
  function panelHead(scope) {
    if (scope.kind === BOARD) return "deliverables - newest first";
    if (scope.kind === "wave") return "this wave's deliverables - newest first";
    if (scope.kind === "task") return `the deliverables of ${scope.id} - newest first`.replace("#", " #");
    return "this conversation's deliverables - newest first";
  }

  /** The panel's head, the search row, the rows, and the corner. */
  function panelHtml(scope, esc = defaultEsc, state = null, query = "") {
    if (!scope) return "";
    const q = String(query == null ? "" : query).trim();
    const count = countFor(scope, state, query);
    return `<div class="ds-head" data-scope-drag="1" title="drag this list by its head - it stays on the screen">
        <span class="ds-label">${esc(panelHead(scope))}</span>
        <button type="button" class="ds-close" data-scope-close="1" title="close (Esc)">\u2715</button>
      </div>
      <div class="ds-search">
        <input type="search" class="ds-search-input" data-scope-search value="${esc(query)}" spellcheck="false" placeholder="search name, title or target - a space means AND, * is a wildcard" aria-label="search these deliverables">
        <button type="button" class="ds-clear" data-scope-search-clear title="clear the search" aria-label="clear the search"${q ? "" : " disabled"}>${esc("\u2715")}</button>
        <span class="ds-count" data-scope-count title="the rows this list is drawing now">${esc(count)}</span>
      </div>
      <div class="ds-body" data-deliver-scope-body="${esc(scope.key)}" role="listbox" aria-label="${esc(CHIP_LABEL)}">${panelBodyHtml(scope, esc, state, query)}</div>
      <span class="ds-grip" data-scope-grip role="separator" aria-orientation="horizontal" aria-label="resize this list" title="drag the corner to resize - the list has a floor and the window is its ceiling"></span>`;
  }

  /**
   * What the body draws: the rows a query leaves, or the sentence for none. THREE answers, not two - a scope with
   * nothing, a scope whose rows the query hid, and rows - because "nothing delivered here yet" over a list the reader
   * just narrowed would claim the deliveries were gone.
   */
  function panelBodyHtml(scope, esc = defaultEsc, state = null, query = "") {
    if (!scope) return "";
    const entries = state && Array.isArray(state.entries) ? state.entries : LIST.entries;
    const rows = rowsFor(entries, scope);
    if (!rows.length) {
      return `<div class="ds-empty">nothing delivered here yet. A run hands something back with one line in its final message: <code>DELIVER file docs/reports/report.html | The report</code></div>`;
    }
    const shown = searchRows(rows, query);
    if (!shown.length) {
      const q = String(query == null ? "" : query).trim();
      return `<div class="ds-empty ds-no-match">no row matches "${esc(q)}". The x beside the box clears the search, and nothing was removed from the list.</div>`;
    }
    return shown
      .map((row) => {
        if (Number(row.seq) !== Number(PENDING)) return rowHtml(row, esc, "panel");
        const name = labelOf(row);
        return `<div class="ap-row ds-row ds-confirm" data-scope-seq="${esc(row.seq)}">
        <span class="ap-confirm mono" title="${esc(row.target)}">Remove ${esc(name)} from this list? The file stays on disk.</span>
        <button type="button" class="ap-del-no" data-scope-forget-no="${esc(row.seq)}">cancel</button>
        <button type="button" class="ap-del-yes" data-scope-forget-yes="${esc(row.seq)}">yes, remove</button>
      </div>`;
      })
      .join("");
  }

  /** The scope an open button or a row belongs to: the panel's own open scope. */
  function panelScope() {
    return OPEN;
  }

  // ---- the page half --------------------------------------------------------------------------------------------------
  function setList(payload = {}) {
    LIST.entries = Array.isArray(payload.entries) ? payload.entries : [];
    LIST.marks = { ...(payload.scopes || {}) };
    const seen = Number(payload.seenSeq);
    if (Number.isFinite(seen) && seen >= 0) LIST.marks[BOARD] = { seq: seen, at: payload.seenAt || null };
    paintAll();
    paintPanel();
    return LIST;
  }

  function setMarks(scopes, seenSeq = null, seenAt = null) {
    LIST.marks = { ...(scopes || LIST.marks) };
    const seen = Number(seenSeq);
    if (Number.isFinite(seen) && seen >= 0) LIST.marks[BOARD] = { seq: seen, at: seenAt || null };
    paintAll();
    return LIST.marks;
  }

  function mergeMarks(scopes) {
    if (!scopes || typeof scopes !== "object") return;
    for (const [key, value] of Object.entries(scopes)) {
      const seq = Number(value && value.seq);
      if (!Number.isInteger(seq) || seq <= 0) continue;
      const current = Number((LIST.marks[key] || {}).seq) || 0;
      if (seq > current) LIST.marks[key] = { seq, at: (value && value.at) || null };
    }
    paintAll();
  }

  /** Repaint every chip on the page from the one state. The tab repaints rebuild the chips; this keeps them honest. */
  function paintAll(doc = root.document) {
    if (!doc || typeof doc.querySelectorAll !== "function") return 0;
    let n = 0;
    for (const el of doc.querySelectorAll("[data-deliver-scope]")) {
      const scope = scopeOf(el.getAttribute("data-deliver-scope"), el.getAttribute("data-deliver-tasks") || "");
      if (!scope) continue;
      const rows = rowsFor(LIST.entries, scope);
      const unseen = unseenFor(LIST.entries, scope, LIST.marks);
      el.classList.toggle("is-none", !rows.length);
      el.classList.toggle("is-new", unseen > 0);
      el.setAttribute("aria-expanded", OPEN && OPEN.key === scope.key ? "true" : "false");
      const title = chipTitle(scope, !rows.length, unseen);
      el.setAttribute("title", title);
      el.setAttribute("aria-label", `${CHIP_LABEL} - ${title}`);
      n += 1;
    }
    return n;
  }

  function panelEl(doc = root.document) {
    if (!doc) return null;
    let el = doc.getElementById(PANEL_ID);
    if (el) return el;
    el = doc.createElement("div");
    el.id = PANEL_ID;
    el.className = "ds-pop";
    el.hidden = true;
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "the deliverables of one task, conversation or wave");
    doc.body.append(el);
    return el;
  }

  // ---- the page half: the frame, the gestures and the paint -------------------------------------------------------

  /** The page zoom, through console-grip's own reader when the page has it, so the two corner gestures agree on units. */
  function zoomOf(doc = root.document) {
    const grip = root.wtConsoleGrip;
    if (grip && typeof grip.zoom === "function") {
      try {
        return grip.zoom();
      } catch {
        /* a harness with no document: fall through to the plain read */
      }
    }
    try {
      const z = parseFloat(root.getComputedStyle((doc || root.document).documentElement).zoom);
      return Number.isFinite(z) && z > 0 ? z : 1;
    } catch {
      return 1;
    }
  }

  /** The window in LAYOUT px, which is the one unit the frame keeps. */
  function layoutView(doc = root.document) {
    const z = zoomOf(doc);
    const vw = Math.max(1, Math.round(num(root.innerWidth, 1200) / z));
    const vh = Math.max(1, Math.round(num(root.innerHeight, 800) / z));
    return { z, vw, vh };
  }

  /**
   * Put the panel's frame on the element, clamped, and keep the module's copy of what was drawn. This is the ONE
   * writer of left/top/width/height, and every repaint and every window resize goes through it: that is why a delivery
   * landing while the reader is reading cannot move the list. A press that has not sized anything leaves the width and
   * height to the sheet, so the list is still exactly as tall as its rows on a first open.
   */
  function frameStyle(el, doc = root.document) {
    if (!el || !OPEN || FRAME.left == null) return null;
    const view = layoutView(doc);
    // NEVER THE FLOOR HERE. This is the writer, not the gesture: growing a size below the floor would move the TOP
    // edge up to keep the taller box on the screen, which is the corner jumping in the reader's hand. The resize's own
    // limitFrame is where the floor belongs; this call only keeps whatever the frame is inside the room.
    const box = clampFrame(
      { x: FRAME.left, y: FRAME.top, w: FRAME.w || el.offsetWidth || 380, h: FRAME.h || el.offsetHeight || 240 },
      view,
      { grow: false },
    );
    FRAME.left = box.x;
    FRAME.top = box.y;
    FRAME.w = box.w;
    FRAME.h = box.h;
    el.style.left = `${box.x}px`;
    el.style.top = `${box.y}px`;
    el.style.right = "auto";
    el.style.bottom = "auto";
    if (FRAME.sized) {
      el.style.width = `${box.w}px`;
      el.style.height = `${box.h}px`;
      el.style.maxWidth = "none";
      el.style.maxHeight = "none";
    } else {
      // THE UNSIZED LIST STILL STOPS AT THE SCREEN. The sheet caps its first-paint height at 60vh, but 60vh is the
      // window's height, not the room under the TOP EDGE the list was given: a list opened low on a short page would
      // grow its last rows past the bottom. The cap is the tighter of the sheet's share and the room under that edge,
      // so the reader never has to drag a list they have not touched to see its foot.
      const room = Math.max(MIN_H, Math.round(view.vh - box.y - GAP));
      el.style.width = "";
      el.style.height = "";
      el.style.maxWidth = "";
      el.style.maxHeight = `${Math.max(MIN_H, Math.min(room, Math.round(view.vh * 0.6)))}px`;
    }
    return box;
  }

  /** The frame the module is holding, as a copy. A test or a gate reads this; the page reads it in frameStyle. */
  function frameOf() {
    return { left: FRAME.left, top: FRAME.top, w: FRAME.w, h: FRAME.h, sized: FRAME.sized, moved: FRAME.moved };
  }

  /** The one door that sets a frame from outside a gesture (a test, a gate, a future restore), clamped to the window. */
  function frameSet(rect, options = {}) {
    const view = layoutView();
    const box = clampFrame(
      { x: num(rect && rect.left, GAP), y: num(rect && rect.top, GAP), w: num(rect && rect.w, 380), h: num(rect && rect.h, 240) },
      view,
      { grow: options.sized != null ? Boolean(options.sized) : FRAME.sized },
    );
    FRAME.left = box.x;
    FRAME.top = box.y;
    FRAME.w = box.w;
    FRAME.h = box.h;
    if (options.sized != null) FRAME.sized = Boolean(options.sized);
    if (options.moved != null) FRAME.moved = Boolean(options.moved);
    frameStyle(panelEl(), root.document);
    return frameOf();
  }

  function paintPanel(doc = root.document) {
    const el = panelEl(doc);
    if (!el || !OPEN) return false;
    el.hidden = false;
    const body = typeof el.querySelector === "function" ? el.querySelector("[data-deliver-scope-body]") : null;
    if (PAINTED === OPEN.key && body) {
      // THE SAME SCOPE IS NOT REBUILT. Only what the new rows changed is replaced, so the search box (and the caret in
      // it) survives the repaint that follows every delivery.
      body.innerHTML = panelBodyHtml(OPEN, defaultEsc, null, QUERY);
      const count = el.querySelector("[data-scope-count]");
      if (count) count.textContent = countFor(OPEN, null, QUERY);
      paintClear(el);
    } else {
      el.innerHTML = panelHtml(OPEN, defaultEsc, null, QUERY);
      PAINTED = OPEN.key;
    }
    frameStyle(el, doc);
    return true;
  }

  /** The clear-x is only pressable while there is something to clear. */
  function paintClear(el) {
    const clear = el && typeof el.querySelector === "function" ? el.querySelector("[data-scope-search-clear]") : null;
    if (!clear) return;
    if (String(QUERY || "").trim()) clear.removeAttribute("disabled");
    else clear.setAttribute("disabled", "");
  }

  function placePanel(chip, doc = root.document) {
    const el = panelEl(doc);
    if (!el || !chip || !doc) return;
    // A place the reader chose is kept for the session; only a list nobody has touched is placed under its chip.
    if (FRAME.moved || FRAME.sized) {
      frameStyle(el, doc);
      return;
    }
    const view = layoutView(doc);
    const r = chip.getBoundingClientRect();
    el.style.left = "0px";
    el.style.top = "0px";
    el.style.width = "";
    el.style.height = "";
    el.style.maxWidth = "";
    el.style.maxHeight = "";
    const w = el.offsetWidth || 380;
    const h = el.offsetHeight || 240;
    const left = Math.max(GAP, Math.min(r.left / view.z, view.vw - w - GAP));
    const below = r.bottom / view.z + 6;
    const top = below + h <= view.vh - GAP ? below : Math.max(GAP, r.top / view.z - 6 - h);
    const box = clampFrame({ x: left, y: top, w, h }, view, { grow: false });
    FRAME.left = box.x;
    FRAME.top = box.y;
    FRAME.w = box.w;
    FRAME.h = box.h;
    frameStyle(el, doc);
  }

  function openScope(chip, doc = root.document) {
    const scope = scopeOf(chip.getAttribute("data-deliver-scope"), chip.getAttribute("data-deliver-tasks") || "");
    if (!scope) return null;
    OPEN = scope;
    PENDING = null;
    QUERY = "";
    PAINTED = "";
    paintPanel(doc);
    placePanel(chip, doc);
    paintAll(doc);
    void markScopeSeen(scope);
    return scope;
  }

  function closeScope(doc = root.document) {
    OPEN = null;
    PENDING = null;
    QUERY = "";
    PAINTED = "";
    const el = doc && doc.getElementById(PANEL_ID);
    if (el) el.hidden = true;
    paintAll(doc);
  }

  function toggleScope(chip, doc = root.document) {
    const scope = scopeOf(chip.getAttribute("data-deliver-scope"), chip.getAttribute("data-deliver-tasks") || "");
    if (!scope) return null;
    if (OPEN && OPEN.key === scope.key) {
      closeScope(doc);
      return null;
    }
    return openScope(chip, doc);
  }

  // A refusal or an answer belongs to the reader. The page's own banner is the board's one voice; a harness without it
  // (a node test) leaves the sentence in the console rather than throwing inside a settle path.
  function say(text) {
    const line = String(text || "");
    if (!line) return;
    if (typeof root.showBanner === "function") return root.showBanner(line);
    try {
      console.warn(`[panel] ${line}`);
    } catch {
      /* a console that cannot take it is not worth a throw */
    }
  }

  const post = (url, body) => {
    const opts = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
    return typeof root.apiFetch === "function" ? root.apiFetch(url, opts) : root.fetch(url, opts);
  };

  /** The same door, for a caller that holds the scope as the string a button carries. */
  function markScopeSeenText(text, tasksCsv = "") {
    const scope = scopeOf(text, tasksCsv);
    return scope ? markScopeSeen(scope) : Promise.resolve(false);
  }

  // Opening a narrowed list IS seeing it, for THAT scope only. The store clamps the seq and only moves the mark
  // forward; a failed POST puts the mark back to the store's own answer on the next read, never a lie on the chip.
  async function markScopeSeen(scope) {
    const rows = rowsFor(LIST.entries, scope);
    const newest = rows.reduce((n, row) => Math.max(n, Number(row.seq) || 0), 0);
    if (!newest || newest <= seenSeqFor(scope, LIST.marks)) return false;
    LIST.marks[scope.key] = { seq: newest, at: new Date().toISOString() };
    paintAll();
    try {
      const answer = await post("/api/deliverables/seen", scope.kind === BOARD ? { seq: newest } : { seq: newest, scope: scope.key });
      const body = await answer.json().catch(() => ({}));
      if (!answer.ok) throw new Error(String(body.error || `HTTP ${answer.status}`));
      if (body.scopes) mergeMarks(body.scopes);
      return true;
    } catch (e) {
      delete LIST.marks[scope.key];
      paintAll();
      say(`could not mark these seen: ${String((e && e.message) || e)}`);
      return false;
    }
  }

  function rowOf(seq) {
    return LIST.entries.find((row) => Number(row.seq) === Number(seq)) || null;
  }

  // The panel's Open: a row the store gave a URL opens a tab in the click (an await before window.open is a popup the
  // browser blocks); everything else is a file the browser cannot render and goes through the store's own route, whose
  // answer says which of launch, focus or reopen happened - the route now raises a window that is already showing the
  // file instead of refusing with a sentence about its own book mark.
  //
  // `href` IS NULL FOR EVERY FILE THE PANEL DOES NOT SERVE, which is every file in a worktree or under a project root:
  // server.js deliverableHref answers a URL only for a target under the panel's own PUBLIC_DIR (measured on the live
  // panel 2026-12-15: 163 of 200 rows). So the second half of this function is not the fallback for a rare row - it is
  // the door every delivered report goes through, POST /api/deliverables/open {seq}, which reads the path out of the
  // store and hands it to the browser this machine uses for that file. The page never sends a path back.
  async function openRow(seq) {
    const row = rowOf(seq);
    if (!row) return false;
    if (row.href) {
      const tab = root.open ? root.open(String(row.href), "_blank") : null;
      if (tab) {
        try {
          tab.opener = null;
        } catch {
          /* a cross-origin tab is already its own */
        }
        return true;
      }
    }
    try {
      const answer = await post("/api/deliverables/open", { seq: Number(seq) });
      const body = await answer.json().catch(() => ({}));
      if (!answer.ok) {
        say(`open deliverable ${seq}: ${body.error || `HTTP ${answer.status}`}`);
        return false;
      }
      // The three answers after a click that did not open a tab of its own: a focus brought the window that already
      // had the file to the front, a reopen had no window to raise and launched the URL again (the browser shows a new
      // tab), and `reused` is a server from before this - said exactly as it always was rather than swallowed.
      if (body.url && root.open) root.open(String(body.url), "_blank");
      else if (body.open === "focus") say("brought the open tab to the front");
      else if (body.open === "reopen") say("opened again in a new tab");
      else if (body.open === "reused" || body.reused) {
        say(`already open ${Math.max(1, Math.round((Number(body.ageMs) || 0) / 1000))}s ago - not opened again, this click started nothing`);
      }
      return true;
    } catch (e) {
      say(`open deliverable ${seq}: ${String((e && e.message) || e)}`);
      return false;
    }
  }

  async function forgetRow(seq) {
    try {
      const answer = await post("/api/deliverables/forget", { seq: Number(seq) });
      const body = await answer.json().catch(() => ({}));
      if (!answer.ok) {
        say(`remove deliverable ${seq}: ${body.error || `HTTP ${answer.status}`}`);
        return false;
      }
      LIST.entries = LIST.entries.filter((row) => Number(row.seq) !== Number(seq));
      PENDING = null;
      // The header list and the card popups read the store, so this page's one read is what repaints them; the
      // panel repaints from the list above whether or not that read lands.
      if (typeof root.deliverFetch === "function") await root.deliverFetch({ quiet: true });
      paintAll();
      paintPanel();
      return true;
    } catch (e) {
      say(`remove deliverable ${seq}: ${String((e && e.message) || e)}`);
      return false;
    }
  }

  // ---- the two gestures: the HEAD drags, the CORNER resizes ------------------------------------------------
  // Only the head is a handle, and only its own chrome: a press on a control inside it (the close button) is that
  // control and starts nothing, and the search row and the body are never handles, so their text stays selectable.
  const PANEL_CONTROL = "button, input, a, select, textarea, [data-scope-close]";

  /** What a press on this target starts: "resize", "drag", or null. Pure, so the rule is readable and testable. */
  function gestureStart(target) {
    if (!target || typeof target.closest !== "function") return null;
    if (target.closest("[data-scope-grip]")) return "resize";
    if (target.closest("[data-scope-drag]") && !target.closest(PANEL_CONTROL)) return "drag";
    return null;
  }

  function panelNode() {
    return root.document && typeof root.document.getElementById === "function" ? root.document.getElementById(PANEL_ID) : null;
  }

  function onPointerDown(event) {
    if (!OPEN || !event || event.button !== 0) return;
    const el = panelNode();
    if (!el || !el.contains(event.target)) return;
    const kind = gestureStart(event.target);
    if (!kind) return;
    const r = el.getBoundingClientRect();
    const view = layoutView();
    // The rect is VISUAL and the frame is LAYOUT: one divide at the press, and every pointer delta divided by the same
    // scale on the way in. The frozen TOP-LEFT edge is the press's, never the drawn box's.
    const box = clampFrame({ x: r.left / view.z, y: r.top / view.z, w: r.width / view.z, h: r.height / view.z }, view, { grow: false });
    const grip = event.target.closest("[data-scope-grip]");
    GESTURE = {
      kind,
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      z: view.z,
      from: box,
      bands: kind === "resize" ? frameBands(box, view) : null,
      moved: false,
      grip,
    };
    try {
      grip?.setPointerCapture?.(event.pointerId);
    } catch {
      /* older pointer stacks: the window listeners still carry the gesture */
    }
    el.classList.add(kind === "resize" ? "is-resizing" : "is-dragging");
    event.preventDefault(); // a drag is not a text selection
  }

  function onPointerMove(event) {
    const g = GESTURE;
    if (!g || !event || event.pointerId !== g.id) return;
    const dx = (event.clientX - g.x) / g.z;
    const dy = (event.clientY - g.y) / g.z;
    if (!g.moved && Math.abs(dx) + Math.abs(dy) < DRAG_SLOP) return;
    g.moved = true;
    const view = layoutView();
    const next = g.kind === "resize" ? frameAfterResize(g.from, dx, dy, view) : frameAfterDrag(g.from, dx, dy, view);
    FRAME.left = next.x;
    FRAME.top = next.y;
    FRAME.w = next.w;
    FRAME.h = next.h;
    if (g.kind === "resize") FRAME.sized = true;
    else FRAME.moved = true;
    frameStyle(panelNode());
    event.preventDefault();
  }

  function onPointerEnd(event) {
    const g = GESTURE;
    if (!g) return;
    if (event && event.pointerId != null && event.pointerId !== g.id) return;
    GESTURE = null;
    try {
      g.grip?.releasePointerCapture?.(g.id);
    } catch {
      /* the grip may have gone with a repaint: nothing to release */
    }
    const el = panelNode();
    if (el && el.classList) el.classList.remove("is-dragging", "is-resizing");
    // A movement is the reader's from now on: a later open keeps the place instead of putting the list back under the
    // chip it came from. A press that moved nothing is a press, and leaves the frame exactly as it found it.
    if (g.moved) {
      FRAME.moved = true;
      frameStyle(el);
    }
  }

  /** A window that shrank under a placed list pulls it back on screen; nothing else about the frame changes. */
  function onViewportResize() {
    if (OPEN) frameStyle(panelNode());
  }

  /** The search box, live: the rows and the count redraw, the input itself is never rebuilt, so the caret stays. */
  function onInput(event) {
    const target = event && event.target;
    if (!target || typeof target.closest !== "function") return;
    const box = target.closest("[data-scope-search]");
    if (!box) return;
    QUERY = String(box.value || "");
    const el = panelNode();
    if (!el || !OPEN) return;
    const body = el.querySelector("[data-deliver-scope-body]");
    if (body) body.innerHTML = panelBodyHtml(OPEN, defaultEsc, null, QUERY);
    const count = el.querySelector("[data-scope-count]");
    if (count) count.textContent = countFor(OPEN, null, QUERY);
    paintClear(el);
  }

  function clearSearch() {
    QUERY = "";
    const el = panelNode();
    const box = el && el.querySelector("[data-scope-search]");
    if (box) {
      box.value = "";
      box.focus?.();
    }
    paintPanel();
  }

  function onClick(event) {
    const target = event.target && event.target.closest ? event.target : null;
    if (!target) return;
    const chip = target.closest("[data-deliver-scope]");
    if (chip && !chip.disabled) {
      event.preventDefault();
      event.stopPropagation();
      toggleScope(chip);
      return;
    }
    if (!OPEN) return;
    const el = panelNode();
    if (!el || !el.contains(target)) return;
    if (target.closest("[data-scope-close]")) {
      event.preventDefault();
      closeScope();
      return;
    }
    const clear = target.closest("[data-scope-search-clear]");
    if (clear) {
      event.preventDefault();
      clearSearch();
      return;
    }
    const open = target.closest("[data-scope-open]");
    if (open) {
      event.preventDefault();
      void openRow(open.getAttribute("data-scope-open"));
      return;
    }
    const no = target.closest("[data-scope-forget-no]");
    if (no) {
      event.preventDefault();
      PENDING = null;
      paintPanel();
      return;
    }
    const yes = target.closest("[data-scope-forget-yes]");
    if (yes) {
      event.preventDefault();
      void forgetRow(yes.getAttribute("data-scope-forget-yes"));
      return;
    }
    const forget = target.closest("[data-scope-forget]");
    if (forget) {
      event.preventDefault();
      PENDING = Number(forget.getAttribute("data-scope-forget"));
      paintPanel();
    }
  }

  function onOutside(event) {
    if (!OPEN) return;
    const el = root.document && root.document.getElementById(PANEL_ID);
    const target = event.target;
    if (el && el.contains(target)) return;
    if (target && target.closest && target.closest("[data-deliver-scope]")) return; // the chip's own click toggles
    closeScope();
  }

  function onKey(event) {
    if (!event) return;
    if (event.key !== "Escape" || !OPEN) return;
    closeScope();
    // The rail's own Escape handler closes the whole assistant panel when the caret is inside it, so a press that
    // folded the list must not also shut the panel the list was in (the same rule waves-lane's reports list follows).
    event.stopImmediatePropagation?.();
    event.stopPropagation?.();
  }

  const CSS = [
    "#as-initiatives .wave-deliver { cursor: pointer; }",
    "#as-initiatives .wave-deliver.is-none { color: var(--tab-ink-3); border-style: dashed; }",
    "#as-initiatives .wave-deliver.is-new { border-color: var(--tab-accent); color: var(--tab-accent); box-shadow: 0 0 0 1px var(--tab-accent), 0 0 10px -2px var(--tab-accent); }",
    "#as-initiatives .wave-deliver[aria-expanded=\"true\"] { border-color: var(--tab-accent); }",
    ".btn-artifacts.has-new { box-shadow: 0 0 0 1px var(--tab-accent, #6aa6ff), 0 0 10px -2px var(--tab-accent, #6aa6ff); }",
    ".ds-pop { position: fixed; z-index: 90; width: 380px; max-width: calc(100vw - 16px); max-height: 60vh; display: flex; flex-direction: column; background: var(--tab-bg, #14161c); border: 1px solid var(--tab-line, #2b2f3a); border-radius: 8px; padding: 6px; box-shadow: 0 14px 40px rgba(0,0,0,0.45); }",
    ".ds-pop[hidden] { display: none; }",
    ".ds-pop.is-dragging, .ds-pop.is-resizing { user-select: none; }",
    ".ds-pop.is-dragging .ds-head { cursor: grabbing; }",
    ".ds-pop.is-resizing .ds-grip { border-color: var(--tab-accent, #6aa6ff); }",
    ".ds-head { display: flex; align-items: center; gap: 8px; padding: 2px 4px 6px; border-bottom: 1px solid var(--tab-line, #2b2f3a); cursor: grab; touch-action: none; }",
    ".ds-label { flex: 1 1 auto; min-width: 0; font-family: var(--tab-font-mono, monospace); font-size: 11px; color: var(--tab-ink-3, #98a0b3); overflow-wrap: anywhere; }",
    ".ds-close { flex: 0 0 auto; background: none; border: 0; color: var(--tab-ink-3, #98a0b3); cursor: pointer; font-size: 12px; }",
    ".ds-search { display: flex; align-items: center; gap: 6px; padding: 4px 2px 5px; border-bottom: 1px solid var(--tab-line, #2b2f3a); }",
    ".ds-search-input { flex: 1 1 auto; min-width: 0; font: inherit; font-size: 11px; color: var(--tab-ink, #e6e9f2); background: var(--tab-raised, #1c1f27); border: 1px solid var(--tab-line, #2b2f3a); border-radius: 4px; padding: 2px 5px; }",
    ".ds-search-input::placeholder { color: var(--tab-ink-3, #98a0b3); }",
    ".ds-clear { flex: 0 0 auto; background: none; border: 0; color: var(--tab-ink-3, #98a0b3); cursor: pointer; font-size: 11px; padding: 0 2px; }",
    ".ds-clear:disabled { opacity: 0.35; cursor: default; }",
    ".ds-count { flex: 0 0 auto; font-family: var(--tab-font-mono, monospace); font-size: 10px; color: var(--tab-ink-3, #98a0b3); white-space: nowrap; }",
    ".ds-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 4px 2px 2px; }",
    ".ds-grip { position: absolute; right: 0; bottom: 0; width: 14px; height: 14px; cursor: nwse-resize; touch-action: none; border-bottom-right-radius: 8px; background: linear-gradient(135deg, transparent 0 52%, var(--tab-ink-3, #98a0b3) 52% 58%, transparent 58% 70%, var(--tab-ink-3, #98a0b3) 70% 76%, transparent 76%); }",
    ".ds-pop .ap-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; padding: 4px; border-radius: 6px; }",
    ".ds-pop .ap-row:hover { background: var(--tab-raised, #1c1f27); }",
    ".ds-pop .ap-kind { flex: 0 0 auto; }",
    ".ds-pop .ds-main { flex: 1 1 16ch; min-width: 0; display: flex; flex-direction: column; gap: 1px; }",
    ".ds-pop .ds-title { text-align: left; background: none; border: 0; padding: 0; color: var(--tab-ink, #e6e9f2); cursor: pointer; font: inherit; overflow-wrap: anywhere; }",
    ".ds-pop .ds-title:hover { text-decoration: underline; }",
    ".ds-pop .ds-target { font-size: 10px; color: var(--tab-ink-3, #98a0b3); overflow-wrap: anywhere; }",
    ".ds-pop .ds-meta { font-size: 10px; color: var(--tab-ink-3, #98a0b3); }",
    ".ds-pop .ap-copy, .ds-pop .ap-del, .ds-pop .ap-del-no, .ds-pop .ap-del-yes { flex: 0 0 auto; font-size: 10px; cursor: pointer; }",
    ".ds-pop .ds-empty { padding: 8px 4px; font-size: 11px; color: var(--tab-ink-3, #98a0b3); overflow-wrap: anywhere; }",
    ".ds-pop .ds-empty code { font-family: var(--tab-font-mono, monospace); }",
    ".ds-pop .ds-confirm { gap: 6px; }",
    ".ds-pop .ap-confirm { flex: 1 1 100%; font-size: 11px; overflow-wrap: anywhere; }",
  ].join("\n");

  function install(options = {}) {
    const doc = options.document || root.document;
    if (!doc || !doc.body || typeof doc.addEventListener !== "function") return false;
    if (!doc.getElementById(STYLE_ID)) {
      const style = doc.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CSS;
      doc.head.appendChild(style);
    }
    panelEl(doc);
    if (BOUND) return true;
    BOUND = true;
    doc.addEventListener("click", onClick);
    doc.addEventListener("mousedown", onOutside);
    doc.addEventListener("keydown", onKey);
    doc.addEventListener("input", onInput);
    // The gestures are delegated from the document for the same reason the console's corner is: the panel is a node
    // whose body is replaced by ordinary repaints, and a listener on the grip would be a listener on a node that no
    // longer exists. The press is capture so a control inside the head cannot eat it before the handle sees it.
    doc.addEventListener("pointerdown", onPointerDown, true);
    if (typeof root.addEventListener === "function") {
      root.addEventListener("pointermove", onPointerMove, true);
      root.addEventListener("pointerup", onPointerEnd, true);
      root.addEventListener("pointercancel", onPointerEnd, true);
      root.addEventListener("lostpointercapture", onPointerEnd, true);
      root.addEventListener("blur", () => onPointerEnd(null), true);
      root.addEventListener("resize", onViewportResize);
    }
    return true;
  }

  root.wtDeliverScopes = {
    BOARD,
    CHIP_LABEL,
    GAP,
    MIN_W,
    MIN_H,
    TASK_KEY_RE,
    taskKey,
    sessionScope,
    taskScope,
    waveScope,
    scopeOf,
    inScope,
    rowsFor,
    seenSeqFor,
    unseenFor,
    hasNew,
    chipTitle,
    chipHtml,
    rowHtml,
    rowsHtml,
    metaText,
    sizeText,
    threadText,
    panelHead,
    panelHtml,
    panelBodyHtml,
    panelScope,
    clampFrame,
    frameBand,
    frameBands,
    limitFrame,
    frameAfterDrag,
    frameAfterResize,
    frameOf,
    frameSet,
    searchTerms,
    searchPattern,
    searchFields,
    rowMatchesQuery,
    searchRows,
    countLine,
    countFor,
    gestureStart,
    setList,
    setMarks,
    mergeMarks,
    paintAll,
    paintPanel,
    openScope,
    closeScope,
    toggleScope,
    openRow,
    forgetRow,
    markScopeSeen,
    markScopeSeenText,
    install,
    CSS,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
