// Ctrl+Q from any host, and the `mine` chip's one-search scope (row 1602).
//
// THE TWO CLAIMS THIS FILE IS THE CONTRACT FOR, and the defect each one answers.
//
//   1. CTRL+Q IS HONOURED FROM EVERY HOST. The caret used to be REFUSED the chord when it sat in a textarea, a
//      card's `.reply-box`, the board's prompt field or any contenteditable (`inComposer`), so the turn search
//      could not be reached from the field the reader was writing in - the one place a filter is usually wanted.
//      The chord is explicit and types no character of its own, so nothing being written is eaten: the caret moves
//      to `#as-search-q`, the text the box already holds is SELECTED, and the press is reported handled
//      (`preventDefault` and `stopPropagation`) so no browser default also fires. Ctrl+Shift+S KEEPS its own
//      text-field refusal, because a bare capital S in a composer must never jump tabs.
//
//   2. `mine` NARROWS ONE SEARCH, NOT A SESSION. The chip is OFF on the served page - `aria-pressed="false"` and
//      the title the OFF state speaks - the reads boot at `all`, and every open of the bar resets the scope to
//      `all` and repaints the chip, so a session that pressed it does not carry the narrower corpus into the next
//      search. The chip's paint has ONE writer (`paintSearchScope`), so the attribute, the title and the state a
//      read sends cannot disagree.
//
// HOW IT IS PROVED. The page's own sources are sliced out of public/assistant.js and RUN here: the window
// keydown's two chord branches, the whole `// ---- the header's turn search` marked region (its state, the chip's
// paint, the reset and `focusSearch`), and `toggleAssistant`'s open block. A slice that cannot be found or parsed
// THROWS, so a rewrite of any of them is a red rather than a silent pass - and a refusal predicate added back
// inside a branch has to be handed in by name, which this file does not do, so it throws instead of passing.
// The chip's default is measured on the SERVED page: a real panel over a temp state directory answers GET /, and
// the button's own attributes are read out of that answer.
//
// NOTHING HERE WEAKENS test/hot-agent-binding.test.js, which still owns "exactly two chords mention q", the plain
// chord's Shift refusal and the one-handler rule.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { startPanel } from "../tools/panel-testkit.mjs";

// Named in full so `npm run test:changed` selects this file when public/assistant.js moves.
const source = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");

// The two sentences the chip speaks, as public/assistant.js writes them.
const OFF_TITLE = "search your own input only - every turn the store kept, not just the page on screen";
const ON_TITLE = "searching your own input only - press for every field";

// ONE STATEMENT, ITS OWN BRACES. Walks from the `{` that opens the statement at `anchor` to its matching close,
// so a branch or a block is taken whole and a half-slice can never run. Quotes are skipped: a brace inside a
// string is not a block. A missing anchor or an unbalanced statement throws, by design.
function blockAt(text, anchor) {
  const at = text.indexOf(anchor);
  assert.ok(at >= 0, `the page still carries this statement: ${anchor}`);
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

// Ctrl+Q's branch, as the window keydown writes it. The anchor is its own condition, not the comment above it:
// the comment is prose and may be reworded, while the chord's modifier test is the binding.
const PLAIN_BRANCH = blockAt(source, 'if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (e.key === "q"');

// Ctrl+Shift+S's branch, which the brief leaves as it is: the refusal is the POINT of that chord.
const SKILLS_BRANCH = blockAt(
  source,
  'if (!e.repeat && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && (e.key === "s"',
);

// The turn search's whole marked region: every declaration it owns is a function, a const or a let, so the region
// runs as one body and hands back the four names these tests drive.
function searchPage(as$) {
  const begin = source.indexOf("// ---- the header's turn search");
  const end = source.indexOf("// ---- the Hot Agent search");
  assert.ok(begin >= 0 && end > begin, "the turn search keeps its marked region in public/assistant.js");
  const region = source.slice(source.indexOf("\n", begin) + 1, end);
  const body =
    '"use strict";\n' +
    region +
    "\nreturn { focusSearch, resetSearchScope, paintSearchScope, scope: () => searchScope, " +
    "setScope: (value) => { searchScope = value; } };";
  return new Function("as$", body)(as$);
}

// The chip the page's own paint writes to, and the box Ctrl+Q lands in. Both record what was done to them.
function chip() {
  return {
    attrs: {},
    title: "",
    setAttribute(name, value) {
      this.attrs[name] = value;
    },
    pressed() {
      return this.attrs["aria-pressed"];
    },
  };
}
function box(value = "") {
  return {
    value,
    focused: 0,
    selected: 0,
    focus() {
      this.focused += 1;
    },
    select() {
      this.selected += 1;
    },
  };
}

// A keydown as the browser hands the handler one: the chord's own fields, a target that can say what host it is,
// and the two refusals the handler is required to make.
function keydown(over = {}) {
  return {
    ctrlKey: true,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    key: "q",
    code: "KeyQ",
    target: null,
    prevented: 0,
    stopped: 0,
    preventDefault() {
      this.prevented += 1;
    },
    stopPropagation() {
      this.stopped += 1;
    },
    ...over,
  };
}

// ---- 1. Ctrl+Q from a textarea, and from a card's reply box ------------------------------------------------

test("Ctrl+Q from a textarea moves the caret to the search box and selects the text it holds", () => {
  const scope = chip();
  const input = box("public/app");
  const as$ = (id) => (id === "as-search-scope" ? scope : id === "as-search-q" ? input : id === "assistant" ? { hidden: false } : null);
  const page = searchPage(as$);
  // The host the branch used to refuse. It is a real textarea as far as the branch can see: the tag, a
  // `closest` that would answer the old composer selector, and the caret.
  const textarea = { nodeType: 1, tagName: "TEXTAREA", closest: (sel) => (String(sel).includes("textarea") ? {} : null) };
  const ev = keydown({ target: textarea });

  new Function("e", "as$", "focusSearch", `"use strict";\n${PLAIN_BRANCH}`)(ev, as$, page.focusSearch);

  assert.equal(input.focused, 1, "the box took the caret from the textarea");
  assert.equal(input.selected, 1, "and selected what it already held, so the first character typed replaces it");
  assert.equal(ev.prevented, 1, "the press is reported handled, so no browser default also fires");
  assert.equal(ev.stopped, 1, "and it does not travel to another handler");
});

test("Ctrl+Q from a card's .reply-box is honoured the same way", () => {
  const scope = chip();
  const input = box("sweeps");
  const reply = {
    nodeType: 1,
    tagName: "DIV",
    className: "reply-box",
    isContentEditable: true,
    closest: (sel) => (String(sel).includes(".reply-box") ? {} : null),
  };
  const ev = keydown({ target: reply });
  const as$ = (id) => (id === "as-search-scope" ? scope : id === "as-search-q" ? input : id === "assistant" ? { hidden: false } : null);
  new Function("e", "as$", "focusSearch", `"use strict";\n${PLAIN_BRANCH}`)(ev, as$, searchPage(as$).focusSearch);

  assert.equal(input.focused, 1, "the reply box's caret yields to the search box");
  assert.equal(input.selected, 1);
  assert.equal(ev.prevented, 1);
  assert.equal(ev.stopped, 1);
});

test("no host is named in the chord's branch, so no host can be refused again", () => {
  // The branch is the whole refusal surface: a predicate that returned early on a textarea would have to stand
  // here. Nothing that names a writing host, and nothing that asks a node what it is, is allowed in it.
  assert.doesNotMatch(
    PLAIN_BRANCH,
    /inComposer|inTextField|textarea|reply-box|\[data-reply\]|job-prompt|contenteditable|closest|activeElement/i,
    "the Ctrl+Q branch asks the host nothing",
  );
  // The refusal helper itself is gone from the file, rather than merely bypassed at one call site.
  assert.doesNotMatch(source, /\binComposer\b/, "the composer refusal is removed, not left for a later caller");
  // And the two refusals the brief keeps are still the chord's own shape: the plain chord refuses Shift, so one
  // press cannot reach both search bars.
  assert.match(PLAIN_BRANCH, /!e\.shiftKey/, "Ctrl+Q refuses every shifted press");
});

test("a closed panel, or a box that is not on the page, is not reported handled", () => {
  const scope = chip();
  const input = box("zzz");
  // A closed panel: the chord belongs to the page, and a hidden float has no box to reach.
  const closed = keydown();
  new Function("e", "as$", "focusSearch", `"use strict";\n${PLAIN_BRANCH}`)(
    closed,
    (id) => (id === "assistant" ? { hidden: true } : id === "as-search-scope" ? scope : id === "as-search-q" ? input : null),
    () => true,
  );
  assert.equal(input.focused, 0, "a closed panel moves nothing");
  assert.equal(closed.prevented, 0, "and swallows nothing");

  // An open panel with no box: focusSearch answers false, and a press that did nothing is not consumed.
  const page = searchPage((id) => (id === "assistant" ? { hidden: false } : id === "as-search-scope" ? scope : null));
  const missing = keydown();
  new Function("e", "as$", "focusSearch", `"use strict";\n${PLAIN_BRANCH}`)(
    missing,
    (id) => (id === "assistant" ? { hidden: false } : id === "as-search-scope" ? scope : null),
    page.focusSearch,
  );
  assert.equal(page.focusSearch(), false, "with no box there is no target");
  assert.equal(missing.prevented, 0, "so the default is left to the browser");
  assert.equal(scope.pressed(), undefined, "and the chip is not repainted by a press that reached nothing");
});

// ---- 2. Ctrl+Shift+S keeps its refusal -------------------------------------------------------------------

const skills = (ev, open, inTextField) =>
  new Function("e", "inTextField", "window", "document", `"use strict";\n${SKILLS_BRANCH}`)(
    ev,
    inTextField,
    { __openSkillsSearch: open },
    { activeElement: null },
  );

test("Ctrl+Shift+S still refuses a caret that is writing in a textarea", () => {
  let opened = 0;
  const ev = keydown({ shiftKey: true, key: "s", code: "KeyS", target: { nodeType: 1, tagName: "TEXTAREA", isContentEditable: false } });
  const inTextField = (node) => Boolean(node && /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName));
  skills(ev, () => (opened += 1), inTextField);

  assert.equal(opened, 0, "a capital S in a composer does not jump tabs");
  assert.equal(ev.prevented, 1, "the chord is still swallowed there, so the browser's Save-As cannot open");
});

test("Ctrl+Shift+S still opens the Skills search from the page at large", () => {
  let opened = 0;
  const ev = keydown({ shiftKey: true, key: "s", code: "KeyS", target: { nodeType: 1, tagName: "DIV" } });
  skills(ev, () => (opened += 1), () => false);

  assert.equal(opened, 1, "from anywhere else the chord opens the tab's search");
  assert.equal(ev.prevented, 1);
});

// ---- 3. The chip's default, measured on the served page ---------------------------------------------------

test("the `mine` chip is OFF on the served page, and says so in its title", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());
  const res = await fetch(`${panel.base}/`);
  assert.equal(res.status, 200, "the panel answered its own page");
  const html = await res.text();

  const at = html.indexOf('id="as-search-scope"');
  assert.ok(at > 0, "the served page carries #as-search-scope");
  const open = html.lastIndexOf("<button", at);
  const close = html.indexOf("</button>", at);
  const button = html.slice(open, close);
  assert.match(button, /aria-pressed="false"/, `the chip is unpressed as served: ${button}`);
  assert.doesNotMatch(button, /aria-pressed="true"/, "no second attribute disagrees with it");
  assert.ok(button.includes(`title="${OFF_TITLE}"`), `the title speaks the OFF state as served: ${button}`);
  assert.match(button.trim(), /mine$/, "and the chip's own word is still `mine`");
});

test("the boot state is `all`, and the one painter writes both the attribute and the title", () => {
  const scope = chip();
  const page = searchPage((id) => (id === "as-search-scope" ? scope : null));

  assert.equal(page.scope(), "all", "the reads boot on every field, which is what the served chip names");
  page.paintSearchScope();
  assert.equal(scope.pressed(), "false", "painting the boot state leaves the chip unpressed");
  assert.equal(scope.title, OFF_TITLE, "and gives it the OFF sentence");

  page.setScope("input");
  page.paintSearchScope();
  assert.equal(scope.pressed(), "true", "the narrowed corpus presses the chip");
  assert.equal(scope.title, ON_TITLE, "and the title says which corpus the next read asks about");
});

// ---- 4. Every open of the bar resets the scope -------------------------------------------------------------

test("the reset returns the scope to all, repaints the chip, and is idle the second time", () => {
  const scope = chip();
  const input = box("");
  const page = searchPage((id) => (id === "as-search-scope" ? scope : id === "as-search-q" ? input : null));

  // A session that pressed the chip: the narrower corpus is in force.
  page.setScope("input");
  page.paintSearchScope();
  assert.equal(scope.pressed(), "true");

  assert.equal(page.resetSearchScope(), true, "the reset reports that it changed something");
  assert.equal(page.scope(), "all", "the next search asks about every field");
  assert.equal(scope.pressed(), "false", "the chip says so");
  assert.equal(scope.title, OFF_TITLE);
  assert.equal(page.resetSearchScope(), false, "already at the default: nothing to repaint, nothing to re-ask");
});

test("Ctrl+Q's own path starts the search it is about to ask at the default scope", () => {
  const scope = chip();
  const input = box("");
  const page = searchPage((id) => (id === "as-search-scope" ? scope : id === "as-search-q" ? input : null));

  page.setScope("input");
  page.paintSearchScope();
  assert.equal(page.focusSearch(), true, "the box is on the page, so the chord succeeds");
  assert.equal(page.scope(), "all", "focusSearch resets the scope before the caret lands");
  assert.equal(scope.pressed(), "false", "and the chip is repainted with it");
  assert.equal(input.focused, 1);
  assert.equal(input.selected, 1);
});

test("every open of the bar resets the scope - and a close does not", () => {
  // The open block of toggleAssistant, taken whole: the call has to stand in the OPEN half, before the paint, and
  // the close half must not reset a scope the reader cannot see the chip of.
  const toggle = blockAt(source, "function toggleAssistant(open");
  const openBlock = blockAt(toggle, "if (state.assistantOpen)");
  const elseAt = toggle.indexOf("else {");
  assert.ok(elseAt > 0, "the open and the close halves are still told apart");
  const closeBlock = blockAt(toggle.slice(elseAt), "else");

  assert.match(openBlock, /\bresetSearchScope\(\)/, "opening the float starts the next search at the default scope");
  assert.ok(
    openBlock.indexOf("resetSearchScope()") < openBlock.indexOf("renderAssistant()"),
    "the reset runs before the paint, so the chip and the rows are drawn from the same state",
  );
  assert.doesNotMatch(closeBlock, /\bresetSearchScope\(\)/, "closing does not move a state the reader cannot see");
});

test("the reset re-asks a filter that is still in the box, so no count describes the old corpus", () => {
  // Two edges of the reset, both of them statements in its own body: it clears the pending debounce and resets the
  // popover's placement, then asks the search again - but only while the box holds text, because an empty box has
  // no answer to replace.
  const reset = blockAt(source, "function resetSearchScope()");
  assert.match(reset, /if \(searchScope !== "input"\) return false;/, "the default is already the answer");
  assert.match(reset, /searchTimer = null;/, "a debounced filter is not left to land under the new scope");
  assert.match(reset, /searchBar\(\)\?\.resetPlacement\(\)/, "the list is placed again for the rows that come back");
  assert.match(reset, /runSearch\(\)/, "and the filter is asked again");
  assert.match(
    reset,
    /if \(String\(as\$\("as-search-q"\)\?\.value \|\| ""\)\.trim\(\)\) \{[\s\S]*runSearch\(\)/,
    "the re-ask stands under the non-empty guard: an empty box has nothing to re-ask",
  );
});
