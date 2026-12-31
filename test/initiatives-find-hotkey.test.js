// CTRL+U FINDS AN INITIATIVE (queue row 1743, moved off Ctrl+I at the reader's ask): the chord, the host rule it is
// answered on, and the pane opener it lands on.
//
// THE READER'S ASK, in his words: Ctrl+I opened the Initiatives tab and put the caret in its search box, but from an
// agent's input box it "will only italicise ... I want to keep the italicise, but I want to change the Initiatives
// search box input hotkey one key to the left to CTRL+U and make sure it works from inside any agents input box". So
// the chord moved one key to the left and the guard moved with it: it is answered from every SINGLE-LINE host, and
// refused only where the reader can be holding a draft.
//
// THE FOUR CLAIMS THIS FILE IS THE CONTRACT FOR, and each is run rather than described:
//
//   1. THE CHORD IS Ctrl+U ALONE. Shift, Alt and Meta refuse it (Ctrl+Shift+U stays the browser's own); a repeated key
//      is answered once; and both `key` values and `code` identify it, so a layout that reports either still answers.
//   2. EVERY SINGLE-LINE HOST ANSWERS IT (row 1743): a text, search, number, password, url or email input, a select,
//      and a press with the caret in a field while the event is aimed at the board. A value in a field is not a draft.
//   3. A TEXTAREA AND A CONTENTEDITABLE REFUSE IT, and no other host does. Those two can hold the only copy of words -
//      the card's reply box and the board's prompt are exactly that - so nothing opens, the words are untouched, the
//      caret stays, and the browser's own default is STILL taken so neither View Source nor underline can fire over a
//      press this panel answered.
//   4. THE KEYDOWN TAKES THE DEFAULT BEFORE EITHER TEST. Ctrl+U is View Source at page level in Chrome on Windows and
//      underline inside a contenteditable; a rename that forgets `preventDefault` trades one swallowed chord for
//      another. The refusal is a refusal of the ACTION, never of the key.
//
// HOW IT IS PROVED. Every half is SLICED OUT OF THE SOURCES AND RUN, the way test/bugs-page-ctrl-b.test.js proves
// Ctrl+B: the chord's own branch and the `inDraftHost` host rule out of public/assistant.js, anchored on the branch's
// modifier test rather than on a comment that may be reworded. The host rule is the FUNCTION ITSELF, not a copy, so a
// host that stops refusing a textarea, or starts refusing an input, is a red here instead of a silent divergence. A
// slice that cannot be found or parsed throws, so a rewrite of the source is a red rather than a silent pass. The
// last case reads the Settings > Keys table and refuses a row that no longer names this handler. Named in full so
// `npm run test:changed` selects this file when either source moves.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const PANEL = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const APP = readFileSync(new URL("../public/app.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");

/** ONE STATEMENT, ITS OWN BRACES: walks from the `{` that opens the statement at `anchor` to its matching close, so a
 *  branch or a function is taken whole and a half-slice can never run. Quotes are skipped. A missing anchor or an
 *  unbalanced statement throws, by design. */
function blockAt(text, anchor) {
  const at = text.indexOf(anchor);
  assert.ok(at >= 0, `the source still carries this statement: ${anchor}`);
  const open = text.indexOf("{", at);
  assert.ok(open >= 0, `the statement at ${anchor} still opens a block`);
  let depth = 0;
  let quote = null;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(at, i + 1);
    }
  }
  throw new Error(`the statement at ${anchor} does not balance on this file`);
}

// The chord's branch, as the float's window keydown writes it. The anchor is its own condition: the comment above it
// is prose and may be reworded, while the modifier test is the binding.
const CHORD = blockAt(PANEL, 'if (!e.repeat && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === "u"');

// The host rule the branch hands the event to, taken OUT OF THE SOURCE and run: a textarea or a contenteditable (or a
// node inside one) refuses, and nothing else does.
const HOST = blockAt(PANEL, "function inDraftHost(node)");
const inDraftHost = new Function(`"use strict";\n${HOST}\nreturn inDraftHost;`)();

/** A keydown as the browser hands the handler one: the chord's fields, the host the caret is in, and the two acts the
 *  handler is required to make. */
function keydown(over = {}) {
  return {
    ctrlKey: true,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    key: "u",
    code: "KeyU",
    target: null,
    prevented: 0,
    stopPropagation() {},
    preventDefault() {
      this.prevented += 1;
    },
    ...over,
  };
}

/** Run the chord's branch with a recorder for the pane's opener and a caret that is (or is not) in a field. */
function press(ev, { active = null } = {}) {
  const opened = [];
  const body = `"use strict";\n${CHORD}`;
  new Function("e", "inDraftHost", "document", "openInitiativeFind", body)(ev, inDraftHost, { activeElement: active }, () => opened.push(ev.key));
  return opened;
}

const BOARD = { nodeType: 1, tagName: "DIV", closest: () => null };
/** A field the reader can have a caret in, as the branch sees it: its tag, its type, its value and its ancestors. */
const field = (tagName, type = "", value = "") => ({ nodeType: 1, tagName, type, value, closest: () => null });
const SINGLE_LINE = ["text", "search", "number", "password", "url", "email"].map((type) => field("INPUT", type, "a value"));
const SELECT = field("SELECT", "", "any project");
const TEXTAREA = field("TEXTAREA", "", "a half-written reply");
const COMPOSER = { nodeType: 1, tagName: "DIV", isContentEditable: true, closest: (sel) => (String(sel).includes("contenteditable") ? { isContentEditable: true, tagName: "DIV" } : null) };
// A node INSIDE a contenteditable: the caret's target is the child, and only `closest` reaches the host.
const IN_COMPOSER = { nodeType: 1, tagName: "SPAN", closest: (sel) => (String(sel).includes("contenteditable") ? { isContentEditable: true, tagName: "DIV" } : null) };
const label = (host) => `${host.tagName}${host.type ? ` type=${host.type}` : ""}`;

test("Ctrl+U from the board opens the Initiatives search and takes the browser's default", () => {
  const ev = keydown({ target: BOARD });
  const opened = press(ev, { active: BOARD });
  assert.deepEqual(opened, ["u"], "the pane's own opener was called once");
  assert.equal(ev.prevented, 1, "the press is reported handled, so Chrome's View Source cannot also open");
});

test("every single-line host answers the chord: text, search, number, password, url, email, and a select (row 1743)", () => {
  for (const host of [...SINGLE_LINE, SELECT]) {
    const before = host.value;
    const ev = keydown({ target: host });
    const opened = press(ev, { active: host });
    assert.deepEqual(opened, ["u"], `${label(host)} is answered: the Initiatives box is the point`);
    assert.equal(ev.prevented, 1, `${label(host)}: the default is taken as well`);
    assert.equal(host.value, before, `${label(host)}: what the field holds is untouched`);
  }
});

test("a caret in a single-line field is answered even when the press is aimed at the board", () => {
  // The target can be the body while the caret sits in a box the event did not name: the branch asks BOTH, and a
  // single-line field is a refusal on neither half.
  for (const host of [...SINGLE_LINE, SELECT]) {
    const ev = keydown({ target: BOARD });
    assert.deepEqual(press(ev, { active: host }), ["u"], `${label(host)}: the caret's host does not keep the chord`);
    assert.equal(ev.prevented, 1);
  }
});

test("Ctrl+U typed inside a textarea does NOT open the search, and the words in it are left alone", () => {
  const ev = keydown({ target: TEXTAREA });
  const opened = press(ev, { active: TEXTAREA });
  assert.deepEqual(opened, [], "a caret in a textarea is a draft the tab must not open over: nothing opens");
  assert.equal(ev.prevented, 1, "and the chord is still swallowed, so neither View Source nor underline can fire");
  assert.equal(TEXTAREA.value, "a half-written reply", "the field's text is exactly what it was");
});

test("Ctrl+U typed inside a contenteditable - or a node within one - still refuses", () => {
  for (const host of [COMPOSER, IN_COMPOSER]) {
    const ev = keydown({ target: host });
    assert.deepEqual(press(ev, { active: host }), [], `${host.tagName}: nothing opens over a draft`);
    assert.equal(ev.prevented, 1, `${host.tagName}: the default is taken as well, so underline cannot run under it`);
  }
});

test("a caret inside a textarea is refused even when the press is aimed at the board", () => {
  const ev = keydown({ target: BOARD });
  assert.deepEqual(press(ev, { active: TEXTAREA }), [], "the caret's host is enough to refuse it");
  assert.equal(ev.prevented, 1);
});

test("a held key lands one press, and a shifted or modified press is not this chord", () => {
  const held = keydown({ target: BOARD, repeat: true });
  assert.deepEqual(press(held, { active: BOARD }), [], "an autorepeating Ctrl+U does not reopen the search");
  assert.equal(held.prevented, 0, "and it is not reported handled, because the branch never ran");
  for (const over of [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: false }]) {
    const ev = keydown({ target: BOARD, ...over });
    assert.deepEqual(press(ev, { active: BOARD }), [], `${JSON.stringify(over)} is not Ctrl+U`);
    assert.equal(ev.prevented, 0, `${JSON.stringify(over)} is left to the browser`);
  }
  // Both `key` values and the code identify the key; another key with the same modifiers is not the chord.
  for (const patch of [{ key: "U" }, { key: "", code: "KeyU" }, { key: "U", code: "" }]) {
    assert.equal(press(keydown({ target: BOARD, ...patch }), { active: BOARD }).length, 1, JSON.stringify(patch) + " answers");
  }
  assert.deepEqual(press(keydown({ target: BOARD, key: "v", code: "KeyV" }), { active: BOARD }), [], "Ctrl+V is nobody's here");
});

test("Ctrl+I no longer answers this chord: the old binding is gone from public/app.js", () => {
  // The branch itself refuses the old key, whatever app.js does.
  const ev = keydown({ target: BOARD, key: "i", code: "KeyI" });
  assert.deepEqual(press(ev, { active: BOARD }), [], "Ctrl+I does not open the Initiatives search any more");
  assert.equal(ev.prevented, 0, "and it is left to the browser, which is where the composer's italic comes from");
  // ...and app.js binds no Ctrl+I listener at all: the chord lives in one place, the float's own keydown.
  assert.equal(/KeyI/.test(APP), false, "public/app.js tests no KeyI: the old handler was removed, not reworded");
  assert.equal(/e\.key !== "i"/.test(APP), false, "public/app.js carries no Ctrl+I branch of its own");
  assert.match(APP, /Ctrl\+I is the Initiatives search's key no longer/, "app.js says where the chord went");
});

// ---- the opener, as public/assistant.js writes it ---------------------------------------------------------------
const openSrc = sliceBetween(PANEL, "  function openInitiativeFind() {", "\n  function openInitiativeCard(id) {");

function openHarness({ open = false, land = true } = {}) {
  const calls = { toggle: [], view: [], render: [], landed: 0 };
  const state = { assistantOpen: open };
  const fn = new Function(
    "assistantStateHome",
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
    () => state,
    (v) => {
      calls.toggle.push(v);
      state.assistantOpen = v;
    },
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
  const renderTail = sliceBetween(PANEL, "restoreInitFocus(host, focusToken);", "scheduleInitRefresh();");
  assert.match(renderTail, /if \(initFindPending && \(landInitFind\(\) \|\| Date\.now\(\) - initFindAt > INIT_FIND_MS\)\) initFindPending = false;/);
  // The ask is answered after the paint and after the reader's own focus is restored, so it wins over a ring the
  // repaint was carrying across.
  const focusAt = renderTail.indexOf("restoreInitFocus(host, focusToken);");
  const landAt = renderTail.indexOf("initFindPending &&");
  assert.ok(landAt > focusAt, "the chord's caret is the last word on focus");
  // ...and it is bounded: a read that arrives long after the press may not steal the caret from a reader who moved on.
  assert.match(PANEL, /const INIT_FIND_MS = 20_000;/);
  assert.match(PANEL, /window\.__assistantFocusInitiativeFind = openInitiativeFind;/);
});

// ---- landInitFind, run -------------------------------------------------------------------------------------------
const landSrc = sliceBetween(PANEL, "  function landInitFind() {", "\n  function openInitiativeFind() {");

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
  const state = { assistantView: { assistant: draw ? "initiatives" : "links" } };
  const make = new Function("assistantStateHome", "as$", "document", `${landSrc}; return landInitFind;`);
  const land = make(() => state, () => host, document);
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

// ---- the Keys tab's own reading of this chord --------------------------------------------------------------------
test("the Settings > Keys row for Ctrl+U names this handler, and still tests the key", async () => {
  await import(new URL("../public/settings-keys.js", import.meta.url).href);
  const TABLE = globalThis.wtSettingsKeys.TABLE;
  const rows = TABLE.filter((row) => row.chord === "Ctrl+U");
  assert.equal(rows.length, 1, "one row for Ctrl+U, not a stale Ctrl+I row beside it");
  assert.equal(TABLE.some((row) => row.chord === "Ctrl+I"), false, "the table no longer advertises Ctrl+I for the Initiatives search");
  const [row] = rows;
  assert.deepEqual(row.keys, ["u", "U"], "the row names the key tokens the handler tests");
  assert.deepEqual(row.mods, ["ctrlKey"], "and the one modifier it tests");
  assert.match(String(row.where), /textarea/, "the where line says where it is refused");
  assert.match(String(row.where), /contenteditable/, "both refusing hosts, named");
  assert.equal(row.sources.length, 1, "one source: the handler that accepts it");
  // THE ROW IS ONLY TRUE IF ITS LINE IS THE HANDLER. The ref is a file:line, so the line is re-read here: a handler that
  // moves without the table following it is a red, which is the whole failure that row exists to catch.
  const ref = row.sources[0];
  const match = /^(.+):(\d+)$/.exec(ref);
  assert.ok(match, `${ref} is a file:line`);
  assert.equal(match[1], "public/assistant.js", `the row points at the float's keydown (${ref})`);
  const lines = PANEL.split("\n");
  assert.match(lines[Number(match[2]) - 1] || "", /window\.addEventListener\("keydown"/, `${ref} is the first line of a keydown handler`);
  const start = PANEL.split("\n").slice(0, Number(match[2]) - 1).join("\n").length;
  const handler = PANEL.slice(start, PANEL.indexOf('if (e.key !== "Escape") return;', start));
  assert.match(handler, /e\.key === "u"/, `${ref}: the handler tests the U key`);
  assert.match(handler, /e\.code === "KeyU"/, `${ref}: and the code, so a layout that reports either answers`);
  assert.match(handler, /e\.ctrlKey/, `${ref}: and Ctrl`);
  assert.match(handler, /inDraftHost\(/, `${ref}: on the draft-host rule, not a fourth predicate`);
});
