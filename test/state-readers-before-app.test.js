// THE THREE READERS THE SHELL LOADS AROUND public/app.js, DRIVEN IN THE PAGE'S OWN ORDER.
//
// public/index.html loads public/board/bugs.js at line 1644 and public/turns.js at line 2071, and public/app.js - the
// file that DECLARES the page's shared `state` - at line 2409. Both readers therefore run while `state` does not
// exist yet, and a press that landed before app.js had run - or a page served while the panel restarts, where app.js
// never loaded at all - threw `Uncaught ReferenceError: state is not defined` out of them. client.log recorded it
// across five restarts, most recently at 2026-12-31T00:41:37.354Z (bugs.js:44) and 00:41:42.696Z (bugs.js:44 twice,
// turns.js:864). public/assistant.js is the third: the shell loads it AFTER app.js on purpose, so it is not a load-order
// case in the same sense, but a page whose /app.js failed leaves it exactly as exposed, and it wrote the assistant's
// own fields onto `state` at its own load - client.log 2026-12-31T01:01:58.119Z, `Uncaught ReferenceError: state is not
// defined (assistant.js:342)`, before anything on its surface drew. All three now read the page's state through one
// accessor each (bugStateHome, turnState, assistantStateHome).
//
// WHAT IS PINNED HERE, and none of it asserts a line of source text:
//   1. loaded in that order with NO `state` at all, the reads the log names answer instead of throwing - bugState()
//      (the press path that writes a note draft), the turn head and peek, the turn-view latch, and the three listeners
//      turns.js arms at load;
//   2. a press that lands first writes into the module's hold, and the first time the page declares its own `state`
//      the SAME cache object becomes `state.bugs`: an early answer is not dropped and there is never a second cache;
//   3. with the page's state declared, both accessors answer that exact object (`===`), which is why the normal path
//      cannot behave differently - it is the same object the page already used;
//   4. the bug entry and the turn view render byte-identically with the page's state and without it (the hold carries
//      an empty board's values), so the fix moved no pixel of either view;
//   5. assistant.js - which the shell loads AFTER app.js - loads with no `state` in the realm at all, publishes the
//      one function app.js calls, and answers every press it arms at load: the bare "a" that opens the float, Escape,
//      Ctrl+P, the float's own toggle, frame and chat renderer, and the pointer moves it listens for. Its own load
//      writes land on the page's own object when app.js ran first, and on a hold with the same values when it did not.
//   6. the same file is RED on origin/main's bytes with the panel's own sentence - `Uncaught ReferenceError: state is
//      not defined` at `state.assistant = state.assistant || null;` - measured by running this file's own load against
//      `git show origin/main:public/assistant.js`; a permanent base arm would turn red the day the base moves, so the
//      measurement is quoted in docs/reports/assistant-state-before-app-2026-12-31.html instead.
//
// WHY A vm. These are classic scripts: no module, no export, a top-level `function` is a global and `state` is a
// top-level `const`. `vm.runInContext` runs the SHIPPED file, and a `const state = {...}` declared by a later script
// is a lexical binding of that context - readable by the functions the earlier scripts declared, and NOT a property
// of the sandbox - which is exactly the browser's own shape.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const bugsSrc = read("../public/board/bugs.js");
const bugsPageSrc = read("../public/board/bugs-page.js");
const turnsSrc = read("../public/turns.js");
const assistantSrc = read("../public/assistant.js");
// The shell's own scripts, in public/index.html's order, loaded from the SHIPPED bytes. assistant.js calls three of
// them at its own load - window.WMApp.assistantWatches, .queueCards and .taskPipelineWindow, each a factory handed this
// file's helpers - and reads wtThemeHue, wtInitiativeFold and wtInitiativeSort while it loads as well, so those files
// are real here rather than stand-ins. None of them reads `state`, so loading them first takes nothing away from what
// this file proves: the page minus app.js, which is the page the recorded throw happened on.
const SHELL = [
  "../public/core/transport.js",
  "../public/core/header-buttons.js",
  "../public/assistant/watches.js",
  "../public/assistant/parked-offer.js",
  "../public/queue-cards.js",
  "../public/assistant/task-pipeline-window.js",
  "../public/core/theme-hue.js",
  "../public/core/initiative-fold.js",
  "../public/core/initiative-sort.js",
  "../public/board/queue-row.js",
  "../public/board/queue-detail.js",
  "../public/board/queue-drag.js",
].map(read);
// The fold book turnIsOpen/toggleTurn hand the state to, loaded the way the page loads it (a classic script on the
// global) so the shipped calls resolve instead of taking a stand-in.
await import("../public/core/turn-fold.js");
const wtTurnFold = globalThis.wtTurnFold;

// The page's own state, as public/app.js's literal gives the fields these two files read. Declared by a script IN the
// context, never passed in as a sandbox property: which of the two comes first is the whole point of this file.
const PAGE_STATE = `const state = {
  projects: new Map(),
  jobs: new Map(),
  jobLines: new Map(),
  pinnedTurns: new Set(),
  codeBoxOpen: new Set(),
  turnOpen: new Map(),
  turnPage: new Map(),
  turnView: { on: false, thread: null, turnId: "", at: 0 },
  turnViewFrame: 0,
};
globalThis.__page = state;`;

const esc = (v) =>
  String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The document both files register on. `dispatch` runs every listener for an event and answers the errors they threw,
// so a case can say WHICH reader threw instead of reporting a blank page. It is also the document assistant.js's own
// load meets: `querySelector`/`getElementById` answer nothing, which is the page with no board in it - the float's
// boot returns at its first `as$("assistant")` instead of painting a surface that is not there.
function fakeDocument() {
  const listeners = new Map();
  return {
    scrollingElement: { scrollTop: 0, scrollHeight: 0, clientHeight: 0 },
    documentElement: { scrollTop: 0, scrollHeight: 0, clientWidth: 1280, clientHeight: 800 },
    body: null,
    activeElement: null,
    hidden: false,
    visibilityState: "visible",
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    createElement: () => ({
      style: { setProperty() {} },
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      appendChild() {},
      setAttribute() {},
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      dataset: {},
      innerHTML: "",
    }),
    dispatch(type, target = null) {
      const thrown = [];
      for (const fn of listeners.get(type) || []) {
        try {
          fn({ type, preventDefault() {}, stopPropagation() {}, target: target || { closest: () => null } });
        } catch (error) {
          thrown.push(error);
        }
      }
      return thrown;
    },
    listenerCount: (type) => (listeners.get(type) || []).length,
    listenerTypes: () => [...listeners.keys()],
    keydown: () => [...(listeners.get("keydown") || [])],
  };
}

// One page: a vm context shaped like the shell (document, esc, the two clocks and the fold book), with NO `state` in
// it. `load` runs a shipped file into it; `run` answers what a page expression answered. The browser globals beyond
// the DOM are the shrunken but honest ones - `window` is the context itself, so a file that publishes `window.X` is
// publishing a page global, and the three clocks are recorded rather than run, because what this file proves is what
// the page ARMS, not what its clocks do a second later.
function page() {
  const document = fakeDocument();
  const frames = [];
  const intervals = [];
  const stored = new Map();
  const windowListeners = new Map();
  const sandbox = {
    document,
    esc,
    relTime: () => "3h",
    CSS: { escape: (v) => String(v) },
    turnLive: (t) => ["queued", "running", "starting"].includes(String(t?.status || "")),
    turnStateText: () => "done · 21s",
    turnTokensTitle: () => "",
    setScroll() {},
    localStorage: {
      getItem: (k) => (stored.has(k) ? stored.get(k) : null),
      setItem: (k, v) => stored.set(k, String(v)),
      removeItem: (k) => stored.delete(k),
    },
    requestAnimationFrame: (fn) => {
      frames.push(fn);
      return frames.length;
    },
    cancelAnimationFrame() {},
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval: (fn, ms) => {
      intervals.push({ fn, ms });
      return intervals.length;
    },
    clearInterval() {},
    addEventListener(type, fn) {
      const list = windowListeners.get(type) || [];
      list.push(fn);
      windowListeners.set(type, list);
    },
    removeEventListener() {},
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    location: { search: "", hash: "", pathname: "/", href: "http://panel.test/" },
    navigator: { userAgent: "node", clipboard: { writeText: async () => {} } },
    history: { replaceState() {}, pushState() {} },
    URLSearchParams,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    isCardScrollport: () => false,
    wtTurnFold,
    console,
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  return {
    ctx,
    document,
    frames,
    intervals,
    stored,
    // One keyboard press, shaped the way a browser sends it, to every handler that listens for it - on the document
    // and on the window, which is where assistant.js's own keys are. Answers what those handlers threw, so a case can
    // name the reader that died instead of reporting a page that did nothing.
    press(event) {
      const thrown = [];
      for (const fn of [...document.keydown(), ...(windowListeners.get("keydown") || [])]) {
        try {
          fn({ type: "keydown", repeat: false, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, preventDefault() {}, stopPropagation() {}, target: { closest: () => null }, ...event });
        } catch (error) {
          thrown.push(error);
        }
      }
      return thrown;
    },
    // The clocks this page armed at a given period, run once. A tick that throws is the defect the recorded log
    // showed a SECOND after load rather than during it, so the periods are kept with their functions.
    tick(ms = 1000) {
      const thrown = [];
      for (const it of intervals.filter((i) => i.ms === ms)) {
        try {
          it.fn();
        } catch (error) {
          thrown.push(error);
        }
      }
      return thrown;
    },
    load: (src) => vm.runInContext(src, ctx),
    run: (expr) => vm.runInContext(expr, ctx),
    declareState: () => vm.runInContext(PAGE_STATE, ctx),
    // The page's own object, held the way a script in that realm holds it (`globalThis.__page` is set beside the
    // declaration, because a lexical `const` is not a property of the sandbox).
    pageState: () => ctx.__page,
  };
}

// The shell's order, exactly: bugs.js, then turns.js, and no app.js at all.
function shellWithoutApp() {
  const p = page();
  p.load(bugsSrc);
  p.load(turnsSrc);
  return p;
}

const ENTRY = {
  id: 1,
  project: "demo-repo",
  title: "the save button answers 404 on the second press",
  body: "first press saves; the second answers 404",
  repro: "1. open /settings\n2. press save\n3. press save again\n   -> 404",
  severity: "blocker",
  status: "open",
  author: "assistant-2",
  anchor: { file: "public/board/bugs.js", snippet: 'const want = String(current || "open").toLowerCase();', commit: "56620aa3f9d3" },
  check: null,
  notes: [],
  research: null,
  found_by: { assistant: "assistant-2", row: "1248", thread: "wtgui-x", jobId: null },
  found_at: { at: "2026-12-19T01:00:00.000Z", commit: "56620aa3f9d3", build: "3.24.2" },
  links: [{ label: "the capture", url: "https://example.invalid/capture.png", path: null }],
  rowId: null,
  rowAssistant: null,
  createdAt: "2026-12-19T01:00:00.000Z",
  updatedAt: "2026-12-19T01:00:00.000Z",
};

const TURN = {
  id: "b1091",
  thread: "panel-assistant-3",
  turn: 30,
  prompt: "read the row, then land the work",
  status: "done",
  startedAt: "2026-12-14T17:47:54.339Z",
  endedAt: "2026-12-14T17:48:15.339Z",
  lines: [
    { kind: "init", text: "run run_4d3a1e67da914d7f8c75e8ef0eda4794 · turn 30", lid: 2, at: 0 },
    { kind: "text", text: "Here it is again, and it got better in the last few minutes.", lid: 7, at: 0 },
  ],
};

// The view either arm draws, as one string: the entry's card and the turn's head plus its peek.
const VIEW =
  'JSON.stringify([bugEntryHtml("demo-repo", globalThis.__entry), turnHead(globalThis.__turn, 0, true), turnPeekLine(globalThis.__turn)])';

function viewOf(p) {
  p.ctx.__entry = ENTRY;
  p.ctx.__turn = TURN;
  return p.run(VIEW);
}

// A press on a bug's note box, the surface client.log recorded twice inside one millisecond.
const notePress = (project, id, value) => ({
  closest: (sel) => (sel === "[data-bug-note-text]" ? { dataset: { bugNoteText: project, bugId: String(id) }, value } : null),
});

// ---- 1. the reads the log named ----------------------------------------------------------------------------------
test("the two readers load ahead of app.js, and every read the client log named answers instead of throwing", () => {
  const p = shellWithoutApp();
  p.ctx.__entry = ENTRY;

  // bugs.js:44 - the press path. A note typed into a bug's box.
  assert.deepEqual(p.document.dispatch("input", notePress("demo-repo", 1, "half typed")).map((e) => `${e.name}: ${e.message}`), [], "a note press answers with no page state");
  assert.equal(p.run('bugState().noteDrafts.get("demo-repo::1")'), "half typed", "and the words are kept, not dropped");
  assert.match(p.run('bugEntryHtml("demo-repo", globalThis.__entry)'), /class="bug-entry sev-blocker status-open"/, "the entry's card still draws");

  // turns.js:864 - the three listeners registered at load.
  assert.equal(p.document.listenerCount("wheel"), 1, "turns.js still arms its one wheel listener");
  assert.deepEqual(p.document.dispatch("wheel").map((e) => `${e.name}: ${e.message}`), [], "and it answers with no page state");
  assert.deepEqual(p.document.dispatch("pointerdown").map((e) => `${e.name}: ${e.message}`), [], "as does the pointer press");
  assert.deepEqual(p.document.dispatch("touchstart").map((e) => `${e.name}: ${e.message}`), [], "and a touch");

  // The turn view's own latch and the reads around it.
  assert.equal(p.run('armTurnView("panel-assistant-3", "b1091").turnId'), "b1091", "the pin arms against a hold, not a throw");
  assert.equal(p.run("standDownTurnView().on"), false, "and stands down");
  assert.equal(p.run("cancelTurnViewFrame()"), undefined, "with no frame to cancel");
  assert.equal(p.run('followPinnedTurn({ id: "b1091" })'), false, "a line arriving for an unarmed pin is not followed");
  assert.equal(p.run("allConversations().length"), 0, "no job store: one empty board, not a throw");
  assert.equal(p.run('turnSeqOf({ id: "b1091", thread: "panel-assistant-3" })'), "?", "a turn with no store answers the old fallback");
  assert.equal(p.run('commandCardHtml("x", "k")'), "", "a page without the command-card module draws nothing");
  assert.equal(p.run("refreshAllBugChips()"), undefined, "the chips' own sweep walks an empty project map");
});

// ---- 1b. the accessor's name is this file's own ------------------------------------------------------------------
test("bugState() answers after the Bugs page loads over it, so the accessor does not collide with a sibling's name", () => {
  const p = page();
  p.load(bugsSrc);
  p.load(bugsPageSrc); // the shell's next script (index.html:1650), and it declares a bugPage() of its own
  p.load(turnsSrc);
  // The first spelling of this accessor was `bugPage()`, which public/board/bugs-page.js already declares: the later
  // script won the global, bugState() called ITS reader, and that reader called bugState() - a real page answered
  // RangeError: Maximum call stack size exceeded before a single card drew. This case is that page.
  assert.equal(p.run("typeof bugStateHome"), "function", "the accessor is a function");
  assert.equal(p.run("bugStateHome !== bugPage"), true, "and it is not the Bugs page's bugPage()");
  assert.equal(p.run('JSON.stringify(Object.keys(bugState()).slice(0, 3))'), '["counts","countsAt","countsLoading"]', "so bugState() answers a cache instead of recursing through the sibling");
  assert.equal(p.run("bugPage() === bugState().page"), true, "and the Bugs page's own reader still reaches the same store");
});

// ---- 2. an early press is not thrown away ------------------------------------------------------------------------
test("a press that lands before the page's state exists keeps its answer, and that cache becomes state.bugs", () => {
  const p = shellWithoutApp();
  p.document.dispatch("input", notePress("demo-repo", 7, "typed before app.js"));
  p.run("globalThis.__early = bugState()");
  assert.equal(p.run('globalThis.__early.noteDrafts.get("demo-repo::7")'), "typed before app.js", "the hold kept the words");

  // app.js runs now, exactly as line 2409 of the shell does it.
  p.declareState();
  assert.equal(p.run("bugState() === globalThis.__early"), true, "the next read adopts the hold's cache, not a new one");
  assert.equal(p.run("state.bugs === globalThis.__early"), true, "so the same cache object is adopted, not replaced");
  assert.equal(p.run('state.bugs.noteDrafts.get("demo-repo::7")'), "typed before app.js", "and the words typed first survive the page's own state");
  assert.equal(p.run("bugState() === state.bugs"), true, "and every later read is the page's cache");
});

// ---- 3. the normal path is the same object ----------------------------------------------------------------------
test("with the page's state declared, both accessors answer that exact object", () => {
  const p = page();
  p.declareState(); // app.js first: the ordinary page
  p.load(bugsSrc);
  p.load(turnsSrc);
  assert.equal(p.run("bugStateHome() === state"), true, "bugs.js reads the page's own state");
  assert.equal(p.run("turnState() === state"), true, "turns.js reads the page's own state");
  // A write lands on the page's object, where the page's own renderers look for it.
  p.run('armTurnView("panel-assistant-3", "b1091")');
  assert.equal(p.pageState().turnView.on, true, "the pin was written onto state.turnView");
  assert.equal(p.pageState().turnView.turnId, "b1091", "and names the turn the press armed it for");
  assert.equal(p.run("turnState() === state"), true, "and no second copy was made along the way");
});

// ---- 4. the two views, byte for byte ----------------------------------------------------------------------------
test("the bug entry and the turn view render byte-identically with and without the page's state", () => {
  const none = shellWithoutApp();
  const after = page();
  after.declareState();
  after.load(bugsSrc);
  after.load(turnsSrc);

  const withoutState = viewOf(none);
  const withState = viewOf(after);
  assert.equal(withoutState, withState, "the same view out of a page with no state and a page that has one");
  // Not vacuous: the string is the real card and the real head, landmark by landmark.
  assert.match(withoutState, /bug-entry sev-blocker status-open/, "the entry's own severity and status classes");
  assert.match(withoutState, /the save button answers 404 on the second press/, "the entry's title");
  assert.match(withoutState, /turn 1 · done · 21s/, "the turn's head");
  assert.match(withoutState, /Here it is again, and it got better in the last few minutes\./, "the turn's peek");
});

// ---- 5. assistant.js: the page with NO app.js -------------------------------------------------------------------
// The shell's own order for the float - every script public/index.html loads before /assistant.js, then the file
// itself, and app.js nowhere. This is `?no-app=1` of tools/verify-state-before-app.mjs, in a vm.
function assistantPage({ withApp = false } = {}) {
  const p = page();
  if (withApp) p.declareState(); // app.js first: the ordinary page
  for (const src of SHELL) p.load(src);
  p.load(assistantSrc);
  return p;
}

test("assistant.js loads with no `state` in the realm, and every press it arms answers", () => {
  const p = assistantPage();
  assert.equal(p.run("typeof state"), "undefined", "app.js really did not run on this page");

  // The file ran to its tail: the one function app.js calls, and the presses the chart and the search reach it by.
  assert.equal(p.run("typeof window.applyAssistant"), "function", "the float published applyAssistant");
  assert.equal(p.run("typeof window.__assistantToggle"), "function", "and the toggle");
  assert.equal(p.run("typeof window.__assistantRenderChat"), "function", "and the chat renderer");
  assert.equal(p.run("typeof window.__assistantFrame"), "function", "and the frame applier");

  // Every listener the file registered at load answers with no page state at all.
  const types = p.document.listenerTypes();
  assert.ok(types.includes("keydown"), `the float armed its keyboard listener (${types.join(", ")})`);
  for (const type of types) {
    assert.deepEqual(p.document.dispatch(type).map((e) => `${e.name}: ${e.message}`), [], `the ${type} listener answers`);
  }

  // The presses themselves. A bare "a" opens the float - the write lands on the hold, and the flag it writes is the
  // proof the press completed rather than dying under it.
  assert.deepEqual(p.press({ key: "a", code: "KeyA" }).map((e) => `${e.name}: ${e.message}`), [], "a bare A answers");
  assert.equal(p.stored.get("wm.assistantOpen"), "1", "and it opened the float");
  assert.deepEqual(p.press({ key: "A", code: "KeyA", shiftKey: true }).map((e) => `${e.name}: ${e.message}`), [], "a capital A answers");
  assert.equal(p.stored.get("wm.assistantOpen"), "1", "and a capital is not the shortcut");
  assert.deepEqual(p.press({ key: "a", code: "KeyA", ctrlKey: true, shiftKey: true }).map((e) => `${e.name}: ${e.message}`), [], "Ctrl+Shift+A answers");
  assert.equal(p.stored.get("wm.assistantOpen"), "0", "and it closed the float again");
  assert.deepEqual(p.press({ key: "Escape", code: "Escape" }).map((e) => `${e.name}: ${e.message}`), [], "Escape answers");
  assert.deepEqual(p.press({ key: "p", code: "KeyP", ctrlKey: true }).map((e) => `${e.name}: ${e.message}`), [], "Ctrl+P answers");
  assert.deepEqual(p.press({ key: "a", code: "KeyA", altKey: true, shiftKey: true }).map((e) => `${e.name}: ${e.message}`), [], "Alt+Shift+A answers");

  // The float's own controls, called the way app.js and the chart call them.
  assert.equal(p.run("window.__assistantToggle(true)"), undefined, "the toggle answers when app.js calls it");
  assert.equal(p.run("window.__assistantToggle(false)"), undefined, "in both directions");
  assert.equal(p.run("window.__assistantRenderChat('panel-assistant')"), undefined, "the chat renderer answers with no card to draw");
  assert.equal(p.run("window.__assistantFrame()"), undefined, "and the frame applier answers with no rail to place");
});

test("the float arms the same clocks on a page with and without app.js, and its one-second tick answers", () => {
  const without = assistantPage();
  const after = assistantPage({ withApp: true });
  const periods = (p) => p.intervals.map((i) => i.ms);
  assert.ok(periods(without).length >= 1, `the float armed its clocks (${periods(without).join(", ")})`);
  assert.ok(periods(without).includes(15_000), "one of them is the bridge's own 15 s read");
  assert.deepEqual(periods(after), periods(without), "and a page with the state arms exactly the same ones");
  // The watch countdown, one tick a second, is armed HERE and paints out of public/assistant/watches.js. It threw
  // `state is not defined` on a page with no app.js until that pane took this file's accessor, so the tick is a case
  // of its own: the clock the float starts is part of what the float must answer for.
  assert.deepEqual(without.tick(1000).map((e) => `${e.name}: ${e.message}`), [], "the one-second watch clock answers with no page state");
  assert.deepEqual(after.tick(1000).map((e) => `${e.name}: ${e.message}`), [], "and on the ordinary page");
});

test("the assistant's own load writes land on the page's object, and on a hold that answers the same values", () => {
  const after = assistantPage({ withApp: true });
  const page = after.pageState();
  // The six lines the recorded throw came out of, read on the page's own object.
  assert.equal(page.assistant, null, "assistant");
  assert.equal(page.assistantThread, "panel-assistant", "assistantThread");
  assert.equal(page.assistantOpen, false, "assistantOpen");
  assert.deepEqual({ ...page.assistantView }, { assistant: "assistant-1", subTab: "chat" }, "assistantView");
  // Nothing dragged yet, so the field is null and `dockWidth()` clamps to DOCK_DEFAULT when the rail is drawn - the
  // same value an ordinary page's first paint uses.
  assert.equal(page.assistantWidth, null, "no remembered rail width");
  assert.equal(page.assistantFloat, null, "and no remembered float rect");

  // The same press on both pages: the float opens and writes the flag it always writes, whichever object it landed on.
  const without = assistantPage();
  assert.deepEqual(without.press({ key: "a", code: "KeyA" }).map((e) => `${e.name}: ${e.message}`), [], "the press answers with no state");
  assert.deepEqual(after.press({ key: "a", code: "KeyA" }).map((e) => `${e.name}: ${e.message}`), [], "and on the ordinary page");
  assert.deepEqual([...without.stored], [...after.stored], "and leaves the same localStorage record the page's own state does");
  assert.equal(page.assistantOpen, true, "which is the page's own field, written by that press");
});