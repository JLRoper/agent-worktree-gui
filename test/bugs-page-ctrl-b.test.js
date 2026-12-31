// CTRL+B: the bug tracker's own chord (queue row 1763).
//
// THE THREE CLAIMS THIS FILE IS THE CONTRACT FOR.
//
//   1. THE CHORD OPENS THE PAGE FROM THE BOARD. Public/assistant.js's window keydown answers Ctrl+B outside every
//      writing host by calling `openBugPageToSearch`, the page's own door, and reports the press handled
//      (`preventDefault`) so the browser's own Ctrl+B - the bookmarks bar - cannot open on top of it.
//   2. A CARET IN A FIELD KEEPS THE CHORD TO ITSELF. An input, a textarea or a contenteditable is the reader
//      WRITING; the page must not open, and the default is still taken so no browser action lands in the field.
//   3. A SECOND PRESS IS NOT A RESET. The page's door puts the caret in its text box; when the page is already open
//      it only moves the caret back there - no paint, so what the reader typed cannot be cleared.
//
// HOW IT IS PROVED. Both halves are SLICED OUT OF THE SOURCES AND RUN, the way test/assistant-search-scope-key.test.js
// proves Ctrl+Q: the chord's own branch out of public/assistant.js (anchored on its modifier test, not on a comment
// that may be reworded) and `openBugPageToSearch` out of public/board/bugs-page.js. A slice that cannot be found or
// parsed throws, so a rewrite of either is a red rather than a silent pass. Named in full so `npm run test:changed`
// selects this file when either source moves.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const PANEL = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
const PAGE = readFileSync(new URL("../public/board/bugs-page.js", import.meta.url), "utf8");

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

// The chord's branch, as the window keydown writes it. The anchor is its own condition: the comment above it is prose
// and may be reworded, while the modifier test is the binding.
const CHORD = blockAt(PANEL, 'if (!e.repeat && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === "b"');

// The page's own door, run on its own so a repaint can be counted.
const DOOR = blockAt(PAGE, "function openBugPageToSearch()");

// The host test the branch hands the event to, spelled as public/assistant.js spells it: contenteditable, an input, a
// textarea or a select, and a node inside one.
function inTextField(node) {
  const el = node && node.nodeType === 1 ? node : null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return true;
  const host = el.closest?.("input, textarea, select, [contenteditable]");
  return Boolean(host && (host.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(host.tagName)));
}

/** A keydown as the browser hands the handler one: the chord's fields, the host the caret is in, and the two acts the
 *  handler is required to make. */
function keydown(over = {}) {
  return {
    ctrlKey: true,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    key: "b",
    code: "KeyB",
    target: null,
    prevented: 0,
    stopPropagation() {},
    preventDefault() {
      this.prevented += 1;
    },
    ...over,
  };
}

/** Run the chord's branch with a recorder for the page's door and a caret that is (or is not) in a field. */
function press(ev, { active = null } = {}) {
  const opened = [];
  const body = `"use strict";\n${CHORD}`;
  new Function("e", "inTextField", "document", "openBugPageToSearch", body)(ev, inTextField, { activeElement: active }, () => opened.push(ev.key));
  return opened;
}

const BOARD = { nodeType: 1, tagName: "DIV", closest: () => null };
const TEXTAREA = { nodeType: 1, tagName: "TEXTAREA", closest: () => null };
const INPUT = { nodeType: 1, tagName: "INPUT", closest: () => null };
const COMPOSER = { nodeType: 1, tagName: "DIV", isContentEditable: true, closest: (sel) => (String(sel).includes("contenteditable") ? {} : null) };

test("Ctrl+B from the board opens the bug tracker with the caret in its box, and takes the browser's default", () => {
  const ev = keydown({ target: BOARD });
  const opened = press(ev, { active: BOARD });
  assert.equal(opened.length, 1, "the page's own door was called");
  assert.equal(ev.prevented, 1, "the press is reported handled, so the bookmarks bar cannot also open");
});

test("Ctrl+B typed inside a textarea does NOT open the page, and the field keeps its default too", () => {
  const ev = keydown({ target: TEXTAREA });
  const opened = press(ev, { active: TEXTAREA });
  assert.deepEqual(opened, [], "a caret in a textarea is the reader writing: the page stays shut");
  assert.equal(ev.prevented, 1, "and the chord is still swallowed, so nothing else claims it");
});

test("Ctrl+B typed inside an input, a select or a contenteditable is refused the same way", () => {
  for (const field of [INPUT, COMPOSER]) {
    const ev = keydown({ target: field });
    assert.deepEqual(press(ev, { active: field }), [], `${field.tagName} refuses the chord`);
    assert.equal(ev.prevented, 1, `${field.tagName}: the default is taken as well`);
  }
});

test("a caret inside a field is refused even when the press is aimed at the board", () => {
  // The target can be the body while the caret sits in a box the event did not name: the branch asks BOTH.
  const ev = keydown({ target: BOARD });
  assert.deepEqual(press(ev, { active: TEXTAREA }), [], "the caret's host is enough to refuse it");
});

test("a held key lands one page, and a shifted or modified press is not this chord", () => {
  const held = keydown({ target: BOARD, repeat: true });
  assert.deepEqual(press(held, { active: BOARD }), [], "an autorepeating Ctrl+B does not reopen the page");
  assert.equal(held.prevented, 0, "and it is not reported handled, because the branch never ran");
  for (const over of [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: false }]) {
    const ev = keydown({ target: BOARD, ...over });
    assert.deepEqual(press(ev, { active: BOARD }), [], `${JSON.stringify(over)} is not Ctrl+B`);
  }
});

test("a page that is already open only moves the caret back into its box, and never repaints", () => {
  const box = { focused: 0, value: "scan cache", focus() { this.focused += 1; } };
  const page = { open: true, el: { querySelector: (sel) => (sel === "[data-bugs-page-filter='q']" ? box : null) } };
  const opened = [];
  const door = new Function(
    "bugPage",
    "document",
    "openBugPage",
    `"use strict";\n${DOOR}\nreturn openBugPageToSearch;`,
  )(() => page, { activeElement: { tagName: "BODY" } }, (...args) => opened.push(args));

  door();
  assert.equal(box.focused, 1, "the caret goes back into the box");
  assert.equal(box.value, "scan cache", "and what it holds is untouched");
  assert.deepEqual(opened, [], "no paint, no read: a second press is not a reset");

  // With the caret already in the box the press does nothing at all - not even a redundant focus.
  const again = { ...page };
  const stillDoor = new Function("bugPage", "document", "openBugPage", `"use strict";\n${DOOR}\nreturn openBugPageToSearch;`)(
    () => again,
    { activeElement: box },
    (...args) => opened.push(args),
  );
  stillDoor();
  assert.equal(box.focused, 1, "a press with the caret already there focuses nothing again");
});

test("a cold press calls the page's own open with the text box named, so the caret lands there", () => {
  const page = { open: false, el: null };
  const opened = [];
  const door = new Function("bugPage", "document", "openBugPage", `"use strict";\n${DOOR}\nreturn openBugPageToSearch;`)(
    () => page,
    { activeElement: { tagName: "BODY" } },
    (...args) => opened.push(args),
  );
  door();
  assert.deepEqual(opened, [[{ filter: "q" }]], "the page opens with its text box named, not with its first select");
});
