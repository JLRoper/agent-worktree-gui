// CTRL+Y OPENS THE CLARIFY POPUP AND LANDS IN ITS SEARCH BOX (row 1060): the chord, the variants it refuses, and
// the opener it lands on.
//
// The reader's ask: from ANYWHERE, including while the caret is in an input, a textarea or a contenteditable,
// Ctrl+Y raises the Clarify popup through the header Clarify button's own call, keeps the filter the search box
// already holds, and leaves the caret at its END. The behaviour is proved on a real page by
// tools/verify-clarify-hotkey.mjs; this file pins the halves a later edit could quietly lose, and runs them:
//
//   1. THE CHORD is Ctrl+Y alone. Shift, Alt and Meta refuse it, so Ctrl+Shift+Y stays a redo in the editors that
//      use it and the OS keeps its own chord; a repeated key is answered once (a held chord is one press); and both
//      `key` values and `code` identify the key, so a layout that reports either still answers.
//   2. THE GUARD IS NO GUARD. Every other shortcut in public/app.js stands aside for a field, and this one must not:
//      the reader's whole point is that it fires while he is typing, so an input, a textarea and a contenteditable
//      all answer it, and so does a press whose target is a plain node while the caret sits in a field.
//   3. THE OPENER is the button's own call. A SHUT popup is raised through clarifyHistoryToggle (the exact call the
//      header button presses) and never a second opener; an OPEN popup is not toggled shut, not reopened and not
//      cleared - the press only moves the caret. The caret lands at the end of the box's value, whatever filter the
//      box holds, and the press never writes the filter.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const clarify = readFileSync(new URL("../public/clarify-history.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");

// ---- the chord, as public/app.js wires it -----------------------------------------------------------------------
const chordSrc = sliceBetween(
  app,
  "// Ctrl+Y is the Clarify popup's key",
  "// Ctrl+I is the Initiatives search's key",
  "public/app.js",
);
const field = (tag = "INPUT") => ({ nodeType: 1, isContentEditable: false, tagName: tag, closest: () => null });
const editable = () => ({ nodeType: 1, isContentEditable: true, tagName: "DIV", closest: () => null });

function chordHarness({ opener = true } = {}) {
  const pressed = [];
  const window = {
    addEventListener: (type, fn) => pressed.push({ type, fn }),
    clarifyHistoryOpenSearch: opener ? () => pressed.calls.push("open") : undefined,
  };
  pressed.calls = [];
  const document = { activeElement: null };
  const context = vm.createContext({ window, document });
  vm.runInContext(chordSrc, context);
  assert.equal(pressed.length, 1, "one keydown listener is wired");
  assert.equal(pressed[0].type, "keydown");
  const press = (patch = {}) => {
    const ev = {
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      key: "y",
      code: "KeyY",
      target: field(),
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...patch,
    };
    pressed[0].fn(ev);
    return ev;
  };
  return { press, calls: pressed.calls, document };
}

test("Ctrl+Y opens the Clarify search once and claims the key", () => {
  const h = chordHarness();
  const ev = h.press();
  assert.deepEqual(h.calls, ["open"]);
  assert.equal(ev.defaultPrevented, true, "the browser's own redo is refused, not only acted on");
});

test("the chord answers inside an input, a textarea and a contenteditable", () => {
  // THE ONE FILTER THIS CHORD MUST NOT HAVE. The board's other shortcuts refuse a field; this one is the reader's
  // way into the search box while he is typing, so every editable target answers it.
  const targets = [
    ["an input", field("INPUT")],
    ["a textarea", field("TEXTAREA")],
    ["a select", field("SELECT")],
    ["a contenteditable", editable()],
    ["a child of a contenteditable", { nodeType: 1, isContentEditable: true, tagName: "SPAN", closest: () => editable() }],
  ];
  for (const [name, target] of targets) {
    const h = chordHarness();
    const ev = h.press({ target });
    assert.deepEqual(h.calls, ["open"], name + " answers the chord");
    assert.equal(ev.defaultPrevented, true, name + "'s redo is refused");
  }
  // The caret is not a second guard either: a press whose target is a plain node while the caret sits in a field
  // still opens the popup and still takes the caret where the reader asked for it.
  const byCaret = chordHarness();
  byCaret.document.activeElement = editable();
  byCaret.press({ target: { nodeType: 1, isContentEditable: false, tagName: "DIV", closest: () => null } });
  assert.deepEqual(byCaret.calls, ["open"]);
});

test("Shift, Alt and Meta refuse the chord, and Ctrl+Shift+Y never opens the popup", () => {
  for (const patch of [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: false }]) {
    const h = chordHarness();
    const ev = h.press(patch);
    assert.deepEqual(h.calls, [], JSON.stringify(patch) + " does not answer the chord");
    assert.equal(ev.defaultPrevented, false, JSON.stringify(patch) + " is left to the browser");
  }
  // The redo half of Ctrl+Shift+Z's family, named in the key and in the code, is the one this page must never take.
  for (const patch of [{ shiftKey: true, key: "Y" }, { shiftKey: true, code: "KeyY" }]) {
    const h = chordHarness();
    assert.equal(h.press(patch).defaultPrevented, false);
    assert.deepEqual(h.calls, []);
  }
});

test("a held key lands one press, and both the key and the code identify it", () => {
  const held = chordHarness();
  held.press({ repeat: true });
  assert.deepEqual(held.calls, [], "e.repeat is ignored");
  for (const patch of [{ key: "Y" }, { key: "", code: "KeyY" }, { key: "Y", code: "" }]) {
    const h = chordHarness();
    h.press(patch);
    assert.deepEqual(h.calls, ["open"], JSON.stringify(patch) + " answers");
  }
  // Another key with the same modifier is not the chord.
  const other = chordHarness();
  other.press({ key: "z", code: "KeyZ" });
  assert.deepEqual(other.calls, []);
});

test("a page whose clarify half has not parsed refuses the chord without eating it", () => {
  const h = chordHarness({ opener: false });
  const ev = h.press();
  assert.equal(ev.defaultPrevented, false, "no opener means no preventDefault");
  assert.deepEqual(h.calls, []);
});

// ---- the opener, as public/clarify-history.js writes it ---------------------------------------------------------
const openSrc = sliceBetween(
  clarify,
  "function clarifyHistoryOpenSearch() {",
  "\nfunction clarifyHistoryShowAll() {",
  "public/clarify-history.js",
);

function openHarness({ open = false, value = "", search = "", box = true } = {}) {
  const calls = { toggle: 0, focus: [], range: [] };
  const node = {
    value,
    focus(opts) {
      calls.focus.push(opts);
    },
    setSelectionRange(a, b) {
      calls.range.push([a, b]);
    },
  };
  const pop = { querySelector: (sel) => (box && sel === "[data-ch-search]" ? node : null) };
  const clarifyHist = { open, search };
  const fn = new Function(
    "clarifyHist",
    "clarifyHistoryToggle",
    "clarifyHistoryPopEl",
    `${openSrc}; return clarifyHistoryOpenSearch;`,
  );
  const run = fn(
    clarifyHist,
    () => {
      calls.toggle += 1;
      clarifyHist.open = true;
    },
    () => pop,
  );
  return { run, calls, node, clarifyHist };
}

test("a shut popup is opened through the toggle the header button presses, then the end of the box is focused", () => {
  const h = openHarness({ open: false, value: "land", search: "land" });
  h.run();
  assert.equal(h.calls.toggle, 1, "the button's own call, and only one opener");
  assert.deepEqual(h.calls.focus, [{ preventScroll: true }], "the page is not moved");
  assert.deepEqual(h.calls.range, [[4, 4]], "the caret sits at the END of the filter");
  assert.equal(h.clarifyHist.search, "land", "the filter the box held is kept");
});

test("an open popup is not toggled shut, not reopened and not cleared: the press only moves the caret", () => {
  const h = openHarness({ open: true, value: "the tree", search: "the tree" });
  h.run();
  assert.equal(h.calls.toggle, 0, "a second toggle would shut what the reader is reading");
  assert.deepEqual(h.calls.range, [[8, 8]]);
  assert.equal(h.clarifyHist.search, "the tree");
});

test("an empty box lands a caret at zero, and a box that has not drawn is a quiet no-op", () => {
  const empty = openHarness({ open: true, value: "", search: "" });
  empty.run();
  assert.deepEqual(empty.calls.range, [[0, 0]]);
  const absent = openHarness({ open: true, box: false });
  assert.doesNotThrow(() => absent.run());
  assert.equal(absent.calls.focus.length, 0);
  assert.equal(absent.calls.range.length, 0);
});
