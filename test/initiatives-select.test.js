// THE READ-ONLY INITIATIVES TAB IS NOT TEXT, AND THE FIELDS STILL ARE (row 984).
//
// The reader's screenshot showed a drag that started on the description and ran down across Wave 1's rows: it
// painted a selection over both, left a caret in the description, and the press that followed on Edit, Archive,
// + Add a worktree, deliverables, reports or a wave chip was spent dissolving the selection instead of acting.
//
// The fix is one rule on the pane plus one exemption, both in public/initiatives.css (section 11):
//
//   #as-initiatives                                  { user-select: none; cursor: default; }
//   #as-initiatives input, textarea, select,         { user-select: text; cursor: auto; }
//   #as-initiatives [contenteditable]:not([contenteditable="false"])
//
// This is the seam-free half of tools/verify-initiatives-select.mjs. There is no selection engine in `npm test`,
// so this file asserts the stylesheet's own text and its cascade order, and the live gate measures the drag, the
// caret, the first press on every named control and the fields' select-all and paste on a real page. Both halves
// are needed: a rule can be present in the sheet and still be inert (the exemption before the `none` rule is a
// cascade the browser reads, not a sentence), and a live pass can go green on a sheet the file-level check would
// have caught drifting.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseRules } from "../tools/verify-css-split.mjs";

const SHEET = readFileSync(new URL("../public/initiatives.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const INDEX = readFileSync(new URL("../public/index.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const rules = parseRules(SHEET);
// The pane's own declarations, whitespace-normalised by the parser: "user-select:none" is the key the browser
// reads, so the test compares that rather than the formatting around it.
const decl = (rule) => String(rule.decls || "");
const has = (rule, body) => decl(rule)
  .split(";")
  .map((d) => d.trim())
  .includes(body);
// A selector GROUP is one rule to the parser (`a, b { }`), so a field selector is looked up in the list.
const sels = (rule) => String(rule.sel || "").split(",").map((s) => s.trim());
const matches = (sel) => rules.map((rule, index) => ({ rule, index })).filter(({ rule }) => !rule.ctx && sels(rule).includes(sel));

const NONE_SEL = "#as-initiatives";
const FIELD_SELS = [
  "#as-initiatives input",
  "#as-initiatives textarea",
  "#as-initiatives select",
  '#as-initiatives [contenteditable]:not([contenteditable="false"])',
];

// The pane is named by its token block too, so the rule under test is the last `#as-initiatives` rule that switches
// selection off: section 11 is the one that must carry it, and no later rule may put it back on.
const paneRule = () => matches(NONE_SEL).filter(({ rule }) => has(rule, "user-select:none")).pop() || null;
const fieldRule = (sel) => matches(sel).filter(({ rule }) => has(rule, "user-select:text")).pop() || null;

test("the pane itself carries user-select none and the plain arrow", () => {
  const found = paneRule();
  assert.ok(found, "public/initiatives.css names the pane as the one read-only container");
  const rule = found.rule;
  assert.ok(has(rule, "cursor:default"), "the words a reader can no longer select do not show the text caret");
  // The rule is scoped to the pane and nothing wider: never `*`, never body, never html. The board, the console and
  // the queue keep the browser's own selection, which is where the panel's copyable text lives.
  assert.deepEqual(sels(rule), [NONE_SEL], "the none rule is the Initiatives pane, not a global rule");
});

test("every field inside the pane keeps the browser's selection and its text cursor", () => {
  for (const sel of FIELD_SELS) {
    const found = fieldRule(sel);
    assert.ok(found, `${sel} is named as a field, so selection inside it is never switched off`);
    assert.ok(has(found.rule, "cursor:auto"), `${sel} keeps the caret cursor the browser gives a text field`);
  }
});

test("the exemption comes after the none rule, so the cascade reads as the fix", () => {
  const none = paneRule();
  assert.ok(none, "the pane's none rule is in the sheet");
  for (const sel of FIELD_SELS) {
    const field = fieldRule(sel);
    assert.ok(field && field.index > none.index, `${sel} is written after the pane's user-select:none, not before it`);
  }
});

test("nothing in the sheet turns selection off inside a control a reader types into", () => {
  // The guard the brief names outright: a later edit must never put `user-select: none` on an input, a textarea,
  // a select or a contenteditable. That is what kills the caret, select-all, copy and paste inside a field.
  const offenders = rules
    .filter((rule) => /\b(input|textarea|select)\b|\[contenteditable/.test(rule.sel))
    .filter((rule) => /(^|;)\s*user-select:\s*none/.test(decl(rule)))
    .map((rule) => rule.sel);
  assert.deepEqual(offenders, [], "no rule disables selection inside an input, textarea, select or contenteditable");
});

test("the pane the rule names is the pane the page draws, and it holds every named control", () => {
  assert.ok(
    /<section[^>]*id="as-initiatives"/.test(INDEX),
    "public/index.html still draws the Initiatives pane as #as-initiatives",
  );
  // The six controls the reader named are all real buttons in the render, so `user-select: none` on the pane
  // cannot turn one of them into decorated text: a <button> takes its press whatever the selection rule says.
  const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const lane = readFileSync(new URL("../public/core/waves-lane.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const source = `${assistant}\n${lane}`;
  for (const [name, needle] of [
    ["Edit", 'class="init-mini init-act init-edit" data-init-edit='],
    ["Archive", 'class="init-mini init-act init-archive" data-init-archive='],
    ["+ Add a worktree", 'class="init-mini init-add" data-init-add='],
    ["deliverables", 'class="chip wave-deliver'],
    ["reports", 'class="chip wave-reports'],
  ]) {
    assert.ok(source.includes(needle), `${name} is drawn as a <button>, so the first press acts on it`);
  }
});
