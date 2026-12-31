// THE TWO READERS THE SHELL LOADS BEFORE public/app.js, DRIVEN IN THE PAGE'S OWN ORDER.
//
// public/index.html loads public/board/bugs.js at line 1644 and public/turns.js at line 2071, and public/app.js - the
// file that DECLARES the page's shared `state` - at line 2409. Both readers therefore run while `state` does not
// exist yet, and a press that landed before app.js had run - or a page served while the panel restarts, where app.js
// never loaded at all - threw `Uncaught ReferenceError: state is not defined` out of them. client.log recorded it
// across five restarts, most recently at 2026-12-31T00:41:37.354Z (bugs.js:44) and 00:41:42.696Z (bugs.js:44 twice,
// turns.js:864).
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
//      an empty board's values), so the fix moved no pixel of either view.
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
// so a case can say WHICH reader threw instead of reporting a blank page.
function fakeDocument() {
  const listeners = new Map();
  return {
    scrollingElement: { scrollTop: 0, scrollHeight: 0, clientHeight: 0 },
    documentElement: { scrollTop: 0, scrollHeight: 0, clientHeight: 0 },
    body: null,
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener() {},
    querySelector: () => null,
    getElementById: () => null,
    createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, appendChild() {}, setAttribute() {} }),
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
  };
}

// One page: a vm context shaped like the shell (document, esc, the two clocks and the fold book), with NO `state` in
// it. `load` runs a shipped file into it; `run` answers what a page expression answered.
function page() {
  const document = fakeDocument();
  const frames = [];
  const ctx = vm.createContext({
    document,
    esc,
    relTime: () => "3h",
    CSS: { escape: (v) => String(v) },
    turnLive: (t) => ["queued", "running", "starting"].includes(String(t?.status || "")),
    turnStateText: () => "done · 21s",
    turnTokensTitle: () => "",
    setScroll() {},
    localStorage: { getItem: () => null, setItem() {} },
    requestAnimationFrame: (fn) => {
      frames.push(fn);
      return frames.length;
    },
    cancelAnimationFrame() {},
    isCardScrollport: () => false,
    wtTurnFold,
  });
  return {
    ctx,
    document,
    frames,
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