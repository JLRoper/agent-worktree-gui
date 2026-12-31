// CTRL+B: the bug tracker's own chord (queue rows 1763 and 1774).
//
// THE THREE CLAIMS THIS FILE IS THE CONTRACT FOR.
//
//   1. THE CHORD OPENS THE PAGE FROM THE BOARD. Public/assistant.js's window keydown answers Ctrl+B by calling
//      `openBugPageToSearch`, the page's own door, and reports the press handled (`preventDefault`) so the browser's
//      own Ctrl+B - the bookmarks bar - cannot open on top of it.
//   2. A SINGLE-LINE FIELD AND A SELECT DO NOT KEEP THE CHORD (row 1774). A caret in a text, search, number, password,
//      url or email input, or in a select, is answered: the page opens and the caret lands in its box. THE REFUSAL IS
//      A TEXTAREA OR A CONTENTEDITABLE AND NO OTHER HOST, because those two can hold the only copy of a draft that the
//      page opening destroys; there the page stays shut, the default is still taken, and the words in the field are
//      left exactly as they were.
//   3. A SECOND PRESS IS NOT A RESET. The page's door puts the caret in its text box; when the page is already open
//      it only moves the caret back there - no paint, so what the reader typed cannot be cleared.
//
// HOW IT IS PROVED. Every half is SLICED OUT OF THE SOURCES AND RUN, the way test/assistant-search-scope-key.test.js
// proves Ctrl+Q: the chord's own branch and the `inDraftHost` host rule out of public/assistant.js (the branch anchored
// on its modifier test, not on a comment that may be reworded), and `openBugPageToSearch` out of
// public/board/bugs-page.js. The host rule is the FUNCTION ITSELF, not a copy, so a host that stops refusing a textarea
// or starts refusing an input is a red here instead of a silent divergence. A slice that cannot be found or parsed
// throws, so a rewrite of either source is a red rather than a silent pass. Named in full so `npm run test:changed`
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
  new Function("e", "inDraftHost", "document", "openBugPageToSearch", body)(ev, inDraftHost, { activeElement: active }, () => opened.push(ev.key));
  return opened;
}

const BOARD = { nodeType: 1, tagName: "DIV", closest: () => null };
/** A field the reader can have a caret in, as the branch sees it: its tag, its type, its value and its ancestors. */
const field = (tagName, type = "", value = "") => ({ nodeType: 1, tagName, type, value, closest: () => null });
const SINGLE_LINE = ["text", "search", "number", "password", "url", "email"].map((type) => field("INPUT", type, "12"));
const SELECT = field("SELECT", "", "any project");
const TEXTAREA = field("TEXTAREA", "", "a half-written reply");
const COMPOSER = { nodeType: 1, tagName: "DIV", isContentEditable: true, closest: (sel) => (String(sel).includes("contenteditable") ? { isContentEditable: true, tagName: "DIV" } : null) };
// A node INSIDE a contenteditable: the caret's target is the child, and only `closest` reaches the host.
const IN_COMPOSER = { nodeType: 1, tagName: "SPAN", closest: (sel) => (String(sel).includes("contenteditable") ? { isContentEditable: true, tagName: "DIV" } : null) };

test("Ctrl+B from the board opens the bug tracker with the caret in its box, and takes the browser's default", () => {
  const ev = keydown({ target: BOARD });
  const opened = press(ev, { active: BOARD });
  assert.equal(opened.length, 1, "the page's own door was called");
  assert.equal(ev.prevented, 1, "the press is reported handled, so the bookmarks bar cannot also open");
});

test("Ctrl+B from any single-line input or a select opens the page and takes the default (queue row 1774)", () => {
  for (const host of [...SINGLE_LINE, SELECT]) {
    const ev = keydown({ target: host });
    const opened = press(ev, { active: host });
    assert.equal(opened.length, 1, `${host.tagName}${host.type ? ` type=${host.type}` : ""} is answered: the page opens`);
    assert.equal(ev.prevented, 1, `${host.tagName}${host.type ? ` type=${host.type}` : ""}: the default is still taken`);
  }
});

test("a caret in a single-line input is answered even when the press is aimed at the board", () => {
  // The target can be the body while the caret sits in a box the event did not name: the branch asks BOTH, and a
  // single-line field is not a refusal on either half.
  const ev = keydown({ target: BOARD });
  assert.equal(press(ev, { active: SINGLE_LINE[0] }).length, 1, "an input's caret does not keep the chord");
  assert.equal(ev.prevented, 1);
});

test("Ctrl+B typed inside a textarea does NOT open the page, and the words in it are left alone", () => {
  const ev = keydown({ target: TEXTAREA });
  const opened = press(ev, { active: TEXTAREA });
  assert.deepEqual(opened, [], "a caret in a textarea is a draft the page must not open over: it stays shut");
  assert.equal(ev.prevented, 1, "and the chord is still swallowed, so nothing else claims it");
  assert.equal(TEXTAREA.value, "a half-written reply", "the field's text is exactly what it was");
});

test("Ctrl+B typed inside a contenteditable - or a node within one - still refuses", () => {
  for (const host of [COMPOSER, IN_COMPOSER]) {
    const ev = keydown({ target: host });
    assert.deepEqual(press(ev, { active: host }), [], `${host.tagName}: the page stays shut over a draft`);
    assert.equal(ev.prevented, 1, `${host.tagName}: the default is taken as well`);
  }
});

test("a caret inside a textarea is refused even when the press is aimed at the board", () => {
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
