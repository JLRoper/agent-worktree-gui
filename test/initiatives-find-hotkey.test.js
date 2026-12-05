// CTRL+I FINDS AN INITIATIVE (row 973): the chord, the guard, and the pane opener it lands on.
//
// The reader's ask: from anywhere outside a contenteditable, Ctrl+I raises the assistant float, brings the ACTIVE
// Initiatives list on screen and puts the caret in [data-init-find] with the box's text selected, so the next word
// typed is a new search. The behaviour is proved on a real page by tools/verify-initiatives-find-hotkey.mjs; this
// file pins the halves a later edit could quietly lose, and runs them:
//
//   1. THE CHORD is Ctrl+I alone. Shift, Alt and Meta refuse it, so Ctrl+Shift+I stays the browser's devtools; a
//      repeated key is answered once (a held chord is one press, not a stream of them); and both `key` values and
//      `code` identify the key, so a layout that reports either still answers.
//   2. THE GUARD is the contenteditable and nothing else. A reply box or a prompt field is where Ctrl+I is italic
//      and is left to the browser; a plain input or textarea has no default on the chord and is answered, which is
//      what lets a search field hand the caret to the Initiatives box.
//   3. THE OPENER raises a shut float, switches the tab to the active map (never Archived), paints the pane and then
//      focuses the live node with its text selected. A box that has not been drawn is parked, and the render that
//      follows the read lands it - the same shape openInitiativeCard's card landing uses.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");

// ---- the chord, as public/app.js wires it -----------------------------------------------------------------------
const chordSrc = app.slice(app.indexOf("// Ctrl+I is the Initiatives search's key"), app.indexOf('$("btn-fetch")'));
const field = () => ({ nodeType: 1, isContentEditable: false, tagName: "INPUT", closest: () => null });
const editable = () => ({ nodeType: 1, isContentEditable: true, tagName: "DIV", closest: () => null });

function chordHarness({ opener = true } = {}) {
  const pressed = [];
  const window = {
    addEventListener: (type, fn) => pressed.push({ type, fn }),
    __assistantFocusInitiativeFind: opener ? () => pressed.calls.push("open") : undefined,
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
      key: "i",
      code: "KeyI",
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

test("Ctrl+I calls the opener once and claims the key", () => {
  const h = chordHarness();
  const ev = h.press();
  assert.deepEqual(h.calls, ["open"]);
  assert.equal(ev.defaultPrevented, true, "the browser default is refused, not only acted on");
});

test("Shift, Alt and Meta refuse the chord, and Ctrl+Shift+I never opens the float", () => {
  for (const patch of [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: false }]) {
    const h = chordHarness();
    const ev = h.press(patch);
    assert.deepEqual(h.calls, [], JSON.stringify(patch) + " does not answer the chord");
    assert.equal(ev.defaultPrevented, false, JSON.stringify(patch) + " is left to the browser");
  }
  // The devtools chord, named in the key and in the code, is the one this page must never claim.
  for (const patch of [{ shiftKey: true, key: "I" }, { shiftKey: true, code: "KeyI" }]) {
    const h = chordHarness();
    assert.equal(h.press(patch).defaultPrevented, false);
    assert.deepEqual(h.calls, []);
  }
});

test("a held key lands one press, and both the key and the code identify it", () => {
  const held = chordHarness();
  held.press({ repeat: true });
  assert.deepEqual(held.calls, [], "e.repeat is ignored");
  for (const patch of [{ key: "I" }, { key: "", code: "KeyI" }, { key: "I", code: "" }]) {
    const h = chordHarness();
    h.press(patch);
    assert.deepEqual(h.calls, ["open"], JSON.stringify(patch) + " answers");
  }
  // Another key with the same modifier is not the chord.
  const other = chordHarness();
  other.press({ key: "j", code: "KeyJ" });
  assert.deepEqual(other.calls, []);
});

test("a contenteditable is left alone, and a plain field is answered", () => {
  // Ctrl+I is italic in a contenteditable: the reply box and the board's prompt are exactly that, so the chord is
  // refused there and the browser keeps its default.
  const composer = chordHarness();
  const ev = composer.press({ target: editable() });
  assert.deepEqual(composer.calls, []);
  assert.equal(ev.defaultPrevented, false, "italic still runs in the composer");

  // A child of a contenteditable is the same host: `isContentEditable` is true on it, and `closest` names the parent
  // for a browser that reports only the attribute.
  const nested = chordHarness();
  nested.press({ target: { nodeType: 1, isContentEditable: true, tagName: "SPAN", closest: () => editable() } });
  assert.deepEqual(nested.calls, []);

  // A text field is not a composer: Ctrl+I has no default there, so it is the chord's.
  for (const tag of ["INPUT", "TEXTAREA", "SELECT"]) {
    const h = chordHarness();
    h.press({ target: { nodeType: 1, isContentEditable: false, tagName: tag, closest: () => null } });
    assert.deepEqual(h.calls, ["open"], tag + " answers the chord");
  }

  // The caret is what decides, not only the event target: a press whose target reports a plain div but whose
  // activeElement is a composer is still the composer's.
  const byCaret = chordHarness();
  byCaret.document.activeElement = editable();
  const caretEv = byCaret.press({ target: field() });
  assert.deepEqual(byCaret.calls, []);
  assert.equal(caretEv.defaultPrevented, false);
});

test("a page whose assistant half has not parsed refuses the chord without eating it", () => {
  const h = chordHarness({ opener: false });
  const ev = h.press();
  assert.equal(ev.defaultPrevented, false, "no opener means no preventDefault");
});

// ---- the opener, as public/assistant.js writes it ---------------------------------------------------------------
const openSrc = sliceBetween(assistant, "  function openInitiativeFind() {", "\n  function openInitiativeCard(id) {");

function openHarness({ open = false, land = true } = {}) {
  const calls = { toggle: [], view: [], render: [], landed: 0 };
  const fn = new Function(
    "state",
    "toggleAssistant",
    "setView",
    "renderAssistantInitiatives",
    "landInitFind",
    `let initFindPending = false;
     let initFindAt = 0;
     let initView = "archived";
     ${openSrc}
     return { open: openInitiativeFind, pending: () => initFindPending, view: () => initView, at: () => initFindAt };`,
  );
  const api = fn(
    { assistantOpen: open },
    (v) => calls.toggle.push(v),
    (patch) => calls.view.push(patch),
    (force) => calls.render.push(force),
    () => {
      calls.landed += 1;
      return land;
    },
  );
  return { api, calls };
}

test("the opener raises a shut float, switches to the active map and paints before it lands", () => {
  const h = openHarness({ open: false, land: false });
  h.api.open();
  assert.deepEqual(h.calls.toggle, [true], "a shut float is opened");
  assert.deepEqual(h.calls.view, [{ assistant: "initiatives" }], "the Initiatives tab is selected");
  assert.equal(h.api.view(), "active", "the ACTIVE list, never Archived");
  assert.deepEqual(h.calls.render, [true], "the paint is forced, so a caret held elsewhere cannot skip it");
  assert.equal(h.api.pending(), true, "a box that has not drawn yet is parked");
  assert.ok(h.api.at() > 0);
  assert.equal(h.calls.landed, 1);
});

test("the opener does not toggle an open float, and clears the park when the live box is there", () => {
  const h = openHarness({ open: true, land: true });
  h.api.open();
  assert.deepEqual(h.calls.toggle, [], "an open float is not closed and reopened");
  assert.equal(h.api.pending(), false, "the live node was focused, so nothing stays parked");
});

test("the render that draws the box lands the parked ask, after the reader's focus is restored", () => {
  const renderTail = sliceBetween(assistant, "restoreInitFocus(host, focusToken);", "scheduleInitRefresh();");
  assert.match(renderTail, /if \(initFindPending && \(landInitFind\(\) \|\| Date\.now\(\) - initFindAt > INIT_FIND_MS\)\) initFindPending = false;/);
  // The ask is answered after the paint and after the reader's own focus is restored, so it wins over a ring the
  // repaint was carrying across.
  const focusAt = renderTail.indexOf("restoreInitFocus(host, focusToken);");
  const landAt = renderTail.indexOf("initFindPending &&");
  assert.ok(landAt > focusAt, "the chord's caret is the last word on focus");
  // ...and it is bounded: a read that arrives long after the press may not steal the caret from a reader who moved on.
  assert.match(assistant, /const INIT_FIND_MS = 20_000;/);
  assert.match(assistant, /window\.__assistantFocusInitiativeFind = openInitiativeFind;/);
});

// ---- landInitFind, run -------------------------------------------------------------------------------------------
const landSrc = sliceBetween(assistant, "  function landInitFind() {", "\n  function openInitiativeFind() {");

function landHarness({ box = true, draw = true } = {}) {
  const calls = { focus: [], select: 0 };
  const document = { activeElement: null };
  const node = {
    focus(opts) {
      calls.focus.push(opts);
      document.activeElement = this;
    },
    select() {
      calls.select += 1;
    },
  };
  const host = { querySelector: (sel) => (box && sel === "[data-init-find]" ? node : null) };
  const make = new Function("state", "as$", "document", `${landSrc}; return landInitFind;`);
  const land = make({ assistantView: { assistant: draw ? "initiatives" : "links" } }, () => host, document);
  return { land, calls, node, document };
}

test("landInitFind focuses the live search box with preventScroll and selects its text", () => {
  const h = landHarness();
  assert.equal(h.land(), true);
  assert.deepEqual(h.calls.focus, [{ preventScroll: true }], "the page is not moved");
  assert.equal(h.calls.select, 1, "what the box held is selected, so the next word replaces it");
  assert.equal(h.document.activeElement, h.node);
});

test("landInitFind refuses when the pane is off screen or the box has not drawn", () => {
  const offPane = landHarness({ draw: false });
  assert.equal(offPane.land(), false, "a tab that is not on screen is never focused into");
  assert.equal(offPane.calls.focus.length, 0);
  const noBox = landHarness({ box: false });
  assert.equal(noBox.land(), false, "a pane still reading has no node to land on");
});
