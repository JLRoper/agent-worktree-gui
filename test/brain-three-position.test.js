// THE CARD'S BRAIN CONTROL IS ONE PRESS WITH THREE POSITIONS, AND THE THIRD ONE OPENS A THOUGHT AS IT ARRIVES.
//
// The reader's four answers (queue row 1306), pinned here on the shipped code, in this order:
//
//   1. the third position opens ONLY a thought that arrives after the press - the ones already on the card stay
//      folded exactly as they are;
//   2. the position is per session card and lives in the same browser store as the switch that was there before
//      (`wtgui.think.<thread>`), so a browser holding "1" today keeps its folded answer;
//   3. a press on a single row still closes it by hand, and nothing about the third position re-opens it - only the
//      record in thinkOpenRows decides, and the next thought is a row of its own;
//   4. ONE press cycles off, folded, auto, off, and thinkingOn answers TRUE for both on-states so no caller outside
//      the switch had to change.
//
// The model is read out of public/turns.js and the arrival rule out of public/board/console-stream.js, both by their
// own markers, and driven with a storage stub and a DOM stub - the page's one implementation, not a copy of it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const turnsSrc = page("public/turns.js");
const streamSrc = page("public/board/console-stream.js");
const convoSrc = page("public/board/conversation.js");

// ---- the switch, as the page holds it ------------------------------------------------------------------------
function loadSwitch({ stored = {}, onRepaint = () => {}, onSnapshot = () => {} } = {}) {
  const store = new Map(Object.entries(stored));
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  const make = new Function(
    "localStorage",
    "renderConversation",
    "markThinkRowsSeen",
    `${turnsSrc}
     return { THINK_KEY, THINK_AUTO, THINK_CYCLE, thinkDefault, thinkMode, thinkingOn, thinkingAuto, thinkNextMode,
              setThinkMode, cycleThinking, setThinking };`,
  );
  const api = make(localStorage, onRepaint, onSnapshot);
  return { ...api, store, get: (k) => store.get(k) };
}

// ---- the arrival rule, as the console holds it ---------------------------------------------------------------
// The block is sliced from its first line to the row's own lid helper, so the harness runs the shipped functions.
function loadArrival(thinkingAuto) {
  const start = streamSrc.indexOf("const thinkOpenRows");
  const end = streamSrc.indexOf("function thinkLid(");
  assert.ok(start > 0 && end > start, "the arrival block is between thinkOpenRows and thinkLid");
  const make = new Function("thinkingAuto", `${streamSrc.slice(start, end)}\nreturn { thinkOpenRows, thinkSeen, thinkAutoOpened, thinkThreadOf, noteThinkArrival, markThinkRowsSeen, leaveThinkAuto };`);
  return make(thinkingAuto);
}

// A row as the console builds one: its lid, its box, and the card it stands in (or none, when it is off the page).
function row({ lid, thread = "panel-assistant-3", connected = true }) {
  const classes = new Set();
  const rowEl = {
    dataset: { lid, thinkRow: "1", ltext: "a thought" },
    isConnected: connected,
    classList: {
      add: (c) => classes.add(c),
      contains: (c) => classes.has(c),
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
    },
    setAttribute: (k, v) => {
      rowEl[k] = String(v);
    },
    closest: (sel) => (sel === ".job[data-thread]" && thread ? { dataset: { thread } } : null),
    queried: classes,
  };
  return rowEl;
}

const ids = (set) => [...set].sort();

test("one press cycles off, folded, auto, and wraps back to off", () => {
  const sw = loadSwitch();
  assert.equal(sw.thinkMode("t1"), "off", "a card with no answer and no default starts off");
  assert.equal(sw.cycleThinking("t1"), "folded");
  assert.equal(sw.thinkMode("t1"), "folded");
  assert.equal(sw.cycleThinking("t1"), "auto");
  assert.equal(sw.thinkMode("t1"), "auto");
  assert.equal(sw.cycleThinking("t1"), "off", "the third press turns it off");
  assert.equal(sw.thinkMode("t1"), "off");
  assert.equal(sw.cycleThinking("t1"), "folded", "and a fourth press starts the walk again");
});

test("thinkingOn is true for BOTH on-states, so callers outside the switch did not change", () => {
  const sw = loadSwitch({ stored: { "wtgui.think.t1": "0" } });
  assert.equal(sw.thinkingOn("t1"), false);
  assert.equal(sw.thinkingAuto("t1"), false);
  sw.cycleThinking("t1");
  assert.equal(sw.thinkingOn("t1"), true, "folded is on");
  assert.equal(sw.thinkingAuto("t1"), false);
  sw.cycleThinking("t1");
  assert.equal(sw.thinkingOn("t1"), true, "auto is on too");
  assert.equal(sw.thinkingAuto("t1"), true);
});

test("the position is per session card, in the store the old switch used", () => {
  const sw = loadSwitch();
  sw.cycleThinking("card-a");
  sw.cycleThinking("card-a");
  sw.cycleThinking("card-b");
  assert.equal(sw.thinkMode("card-a"), "auto");
  assert.equal(sw.thinkMode("card-b"), "folded", "the other card kept its own answer");
  assert.equal(sw.get("wtgui.think.card-a"), "auto");
  assert.equal(sw.get("wtgui.think.card-b"), "1", "folded is the token a two-state switch already wrote");
  // A browser that holds the old answers keeps them: "1" is folded, "0" is off.
  const old = loadSwitch({ stored: { "wtgui.think.card-c": "1", "wtgui.think.card-d": "0", "wtgui.think": "1" } });
  assert.equal(old.thinkMode("card-c"), "folded");
  assert.equal(old.thinkMode("card-d"), "off");
  assert.equal(old.thinkMode("card-e"), "folded", "a card with no answer of its own follows the global default");
});

test("setThinking still works for on/off callers, and never downgrades the third position", () => {
  const sw = loadSwitch();
  sw.setThinking("t1", true);
  assert.equal(sw.thinkMode("t1"), "folded", "on, from off, is the folded state it always was");
  sw.setThinking("t1", false);
  assert.equal(sw.thinkMode("t1"), "off");
  sw.setThinking("t1", true);
  sw.setThinkMode("t1", "auto");
  sw.setThinking("t1", true);
  assert.equal(sw.thinkMode("t1"), "auto", "asked for on while already on, the third position stays");
});

test("the two-state handler on the same click does not undo the press", () => {
  // public/app.js answers the same click with `setThinking(thread, !thinkingOn(thread))`, right after this file's
  // listener. Its write must be the one that is dropped, or the cycle can never reach the third position.
  const sw = loadSwitch();
  sw.cycleThinking("t1"); // off -> folded
  sw.setThinking("t1", !sw.thinkingOn("t1")); // what app.js does on the same click, same task
  assert.equal(sw.thinkMode("t1"), "folded", "the press stands");
  sw.cycleThinking("t1"); // folded -> auto
  sw.setThinking("t1", !sw.thinkingOn("t1"));
  assert.equal(sw.thinkMode("t1"), "auto", "and the third position is reachable from the button");
  sw.cycleThinking("t1"); // auto -> off
  sw.setThinking("t1", !sw.thinkingOn("t1"));
  assert.equal(sw.thinkMode("t1"), "off", "the third press turns it off and stays off");
  // Away from a press, the setter is the plain setter: the stamp it consumed is gone.
  sw.setThinking("t1", true);
  assert.equal(sw.thinkMode("t1"), "folded", "a later on/off caller is heard");
});

test("the press into the third position records the thoughts already on the card", () => {
  const seen = [];
  const sw = loadSwitch({ onSnapshot: (card) => seen.push(card) });
  sw.cycleThinking("t1", { id: "card" }); // folded
  sw.cycleThinking("t1", { id: "card" }); // auto
  assert.deepEqual(seen.map((c) => c.id), ["card"], "the snapshot is taken once, entering auto");
});

test("a thought that arrives while the card is in the third position opens by itself", () => {
  let auto = true;
  const c = loadArrival(() => auto);
  const fresh = row({ lid: "think:100" });
  assert.equal(c.noteThinkArrival(fresh), true, "a new lid on the page is an arrival");
  assert.deepEqual(ids(c.thinkOpenRows), ["think:100"], "and it lands in the one record every row is drawn from");
  assert.equal(fresh.queried.has("is-open"), false, "the row's own class is written by the fit, not by this call");
});

test("the back catalogue never opens: a row built off the page, or one already seen", () => {
  const c = loadArrival(() => true);
  const offpage = row({ lid: "think:1", connected: false });
  assert.equal(c.noteThinkArrival(offpage), false, "a row built off-page is a batch paint, so it is history");
  assert.equal(c.thinkSeen.has("think:1"), true, "and it is recorded as seen, so its landing cannot open it either");
  // The same row, now inserted: already seen, so still shut.
  offpage.isConnected = true;
  assert.equal(c.noteThinkArrival(offpage), false, "a lid already drawn is not new");
  assert.deepEqual(ids(c.thinkOpenRows), [], "nothing was opened");
  // The press's snapshot does the same for the rows that ARE on the card.
  const shown = row({ lid: "think:2" });
  const card = { querySelectorAll: () => [shown, row({ lid: "think:3" })] };
  assert.equal(c.markThinkRowsSeen(card), 2, "two rows recorded");
  assert.equal(c.noteThinkArrival(shown), false, "a thought that was on the card at the press stays folded");
});

test("folded and off behave exactly as they did: no arrival ever opens a row", () => {
  for (const mode of ["folded", "off"]) {
    const c = loadArrival(() => mode === "auto");
    assert.equal(c.noteThinkArrival(row({ lid: "think:7" })), false, `${mode}: nothing opens`);
    assert.deepEqual(ids(c.thinkOpenRows), [], `${mode}: the record is untouched`);
  }
});

test("a row the reader closed by hand is closed for good until the next thought arrives", () => {
  const c = loadArrival(() => true);
  const first = row({ lid: "think:10" });
  c.noteThinkArrival(first);
  // The reader's press (public/app.js): the class is toggled shut and the lid leaves the record.
  c.thinkOpenRows.delete("think:10");
  assert.equal(c.thinkOpenRows.has("think:10"), false, "the hand collapse is the record");
  // A delta re-fits the same row: the rule is that record, so nothing re-opens it.
  assert.equal(c.noteThinkArrival(first), false, "the same lid is never an arrival twice");
  assert.equal(c.thinkOpenRows.has("think:10"), false, "still shut");
  // The next thought is a NEW row, and it opens on its own.
  assert.equal(c.noteThinkArrival(row({ lid: "think:11" })), true);
  assert.deepEqual(ids(c.thinkOpenRows), ["think:11"], "the next thought opened, the closed one did not");
});

test("leaving the third position closes what IT opened, and leaves the reader's own opens alone", () => {
  const c = loadArrival(() => true);
  c.noteThinkArrival(row({ lid: "think:20" }));
  c.noteThinkArrival(row({ lid: "think:21" }));
  // A row the READER opened: in the same record, not in the position's own set.
  c.thinkOpenRows.add("think:19");
  assert.deepEqual(ids(c.thinkOpenRows), ["think:19", "think:20", "think:21"]);
  assert.equal(c.leaveThinkAuto(), 2, "two rows were the position's to close");
  assert.deepEqual(ids(c.thinkOpenRows), ["think:19"], "the reader's row stays open: folded means the reasoning folded, not their choice undone");
  assert.deepEqual(ids(c.thinkAutoOpened), [], "the position's record is empty again");
  // ...and the press into folded redraws every row from that record, so the once-open rows are shut.
  assert.equal(c.leaveThinkAuto(), 0, "called again, it changes nothing");
});

test("the button carries no words in any state, and the title is where the position is said", () => {
  // The face of the control is the glyph and nothing else: the three positions live in the class and the title.
  assert.match(convoSrc, /<button class="btn-think[^`]*>🧠<\/button>/, "the button's face is the glyph alone");
  const face = /<button class="btn-think[^>]*>(.*?)<\/button>/.exec(convoSrc);
  assert.ok(face, "the button markup is in the renderer");
  assert.equal(face[1], "\u{1F9E0}", "no words beside the glyph: the face is exactly one glyph");
  // Three sentences, one per position, each naming what the press will do next.
  assert.match(convoSrc, /"new thoughts open as they arrive; a press turns this session's reasoning off"/);
  assert.match(convoSrc, /"this session's reasoning is shown folded to a few lines; a press opens new thoughts as they arrive"/);
  assert.match(convoSrc, /"reasoning is hidden; a press shows this session's reasoning as rows of the console/);
  // The third position has a look of its own, and the two older states keep theirs.
  const css = page("public/console.css");
  assert.match(css, /button\.btn-think\.is-on\.is-auto\s*\{[^}]*color:/, "the third state is inked in console.css");
  const head = page("public/console-head.css");
  assert.match(head, /button\.btn-think\.is-on\s*\{[^}]*#c8a6ff/, "folded keeps the state ink it had");
  assert.match(head, /button\.btn-think\s*\{[^}]*var\(--dimmer\)/, "off keeps the quiet glyph it had");
});
