// THE QUEUE ROW'S INITIATIVE CHIP: the markup, the line it shares with the pipeline chip, the press, and the one-line
// rule the reader asked for (queue row 928).
//
// The row already names what a task is waiting on and which pipeline carries it. This adds the task's initiative on
// the SAME line, taking the pipeline chip's place while the pipeline chip moves to its right. The five halves pinned
// here, each read out of the file that draws or wires it rather than a copy of its string:
//
//   1. THE CHIPS (public/board/queue-detail.js `queueInitiativeChips`): one button per initiative, in the order the read
//      handed them (lib/initiative-task.js sorted them), each carrying the id the opener needs and a title naming the
//      initiative AND its position;
//   2. THE MUTED CHIP: a task in no initiative draws one muted "no initiative" button with an EMPTY id, and a task whose
//      store could not be read draws the same button with the store's own reason in its title - absence is never silent;
//   3. THE LINE: the initiative group is drawn INSIDE the pipeline row and BEFORE the pipeline span, so one press goes
//      to the whole piece of work and the pipeline chip keeps its own press beside it;
//   4. THE PRESS (public/assistant.js): capture phase, stopPropagation so the row body's console opener cannot also fire,
//      a named id opening THAT card through the page's one opener, and the empty id opening the tab unfiltered;
//   5. NO SECOND ROW: the sheet says the row never wraps (flex-wrap nowrap, the group shrinks, every chip ellipsises at
//      a cap) and the browser gate tools/verify-queue-initiative-chip.mjs measures the height it produces.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { sliceBetween } from "../tools/panel-testkit.mjs";
import { readStyleSheets } from "./style-sheets.js";

const detail = readFileSync(new URL("../public/board/queue-detail.js", import.meta.url), "utf8");
const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const attr = (tag, name) => {
  const m = new RegExp(`${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : null;
};
const tagsOf = (html) => [...html.matchAll(/<button[^>]*class="as-task-init[^"]*"[^>]*>/g)].map((m) => m[0]);

// The renderer's own code, cut from the module that draws it.
const chipsCode = sliceBetween(detail, "  function queueInitiativeChips(t, id) {", "\n  // The row's FLOW press");
const queueInitiativeChips = new Function("esc", `${chipsCode}; return queueInitiativeChips;`)(esc);

test("two initiatives draw two chips, in the order the read handed them, each naming its position", () => {
  const html = queueInitiativeChips(
    {
      id: 928,
      initiatives: [
        { id: "init-a", title: "SSO migration", position: 1 },
        { id: "init-g", title: "Gateway cutover", position: 4 },
      ],
    },
    "assistant-3",
  );
  const tags = tagsOf(html);
  assert.equal(tags.length, 2);
  assert.deepEqual(
    tags.map((tag) => attr(tag, "data-as-qinit")),
    ["init-a", "init-g"],
  );
  assert.deepEqual(
    tags.map((tag) => attr(tag, "data-as-qown")),
    ["assistant-3", "assistant-3"],
  );
  // The title names the initiative AND its position, and it is the press's own promise.
  assert.equal(
    attr(tags[0], "title"),
    "initiative SSO migration, position 1 - open the Initiatives tab with this card unfolded, scrolled to and flashed once",
  );
  assert.equal(
    attr(tags[1], "title"),
    "initiative Gateway cutover, position 4 - open the Initiatives tab with this card unfolded, scrolled to and flashed once",
  );
  assert.match(html, />SSO migration<\/button>.*>Gateway cutover<\/button>/);
});

test("a chip with no position number falls back to its place in the list", () => {
  const tags = tagsOf(queueInitiativeChips({ initiatives: [{ id: "one", title: "First" }, { id: "two", title: "Second" }] }, "assistant-3"));
  assert.match(attr(tags[1], "title"), /position 2/);
});

test("a task in no initiative draws ONE muted chip with an empty id, and nothing that opens a card", () => {
  const html = queueInitiativeChips({ id: 5, initiatives: [], initiativesWhy: "no initiative holds this task's worktree" }, "assistant-3");
  const tags = tagsOf(html);
  assert.equal(tags.length, 1);
  assert.equal(attr(tags[0], "data-as-qinit"), "");
  assert.match(tags[0], /class="as-task-init is-none"/);
  assert.match(attr(tags[0], "title"), /^no initiative: no initiative holds this task's worktree - open the Initiatives tab/);
  assert.match(html, />no initiative<\/button>/);
});

test("an unreadable store draws the same muted chip, with the store's own reason in the title", () => {
  const why = "the initiatives store could not be read (Unexpected token } in JSON at position 40)";
  const tags = tagsOf(queueInitiativeChips({ initiatives: [], initiativesWhy: why }, "assistant-3"));
  assert.equal(tags.length, 1);
  assert.equal(attr(tags[0], "data-as-qinit"), "");
  assert.match(attr(tags[0], "title"), /the initiatives store could not be read/);
  assert.match(attr(tags[0], "title"), /Unexpected token/);
});

test("a list with no readable title draws the muted chip rather than a blank chip", () => {
  const tags = tagsOf(queueInitiativeChips({ initiatives: [{ id: "x", title: "" }], initiativesWhy: "no initiative holds this task's worktree" }, "assistant-3"));
  assert.equal(tags.length, 1);
  assert.equal(attr(tags[0], "data-as-qinit"), "");
});

test("the initiative group rides the meta line after the budget, before the pipeline chip", () => {
  // QUEUE ROW 1009: the group and the pipeline chip left their own row for the meta line, so the slice is the meta
  // line's own markup and the order is the one the reader asked for: budget, initiative, pipeline.
  const meta = /<div class="as-task-meta-line">([\s\S]*?)<\/div>/.exec(detail);
  assert.ok(meta, "the meta line is drawn where this test expects it");
  const markup = meta[1];
  const budget = markup.indexOf("queueBudgetChip(t)");
  const inits = markup.indexOf('<span class="as-task-inits">');
  const pipeline = markup.indexOf('<span class="as-task-pipeline">');
  assert.ok(budget >= 0 && inits > budget && pipeline > inits, `budget at ${budget}, initiative group at ${inits}, pipeline span at ${pipeline}`);
  // One line: the group is spans and buttons, with no block element and no break between the two groups.
  assert.equal((markup.match(/<div|<\/div>/g) || []).length, 0);
  assert.ok(!markup.includes("<br"));
  assert.match(markup, /<span class="as-task-inits">\$\{queueInitiativeChips\(t, id\)\}<\/span><span class="as-task-pipeline">\$\{queuePipelineChip\(t, id\)\}\$\{queueFlowButton\(t, id\)\}/);
  assert.equal(detail.includes("as-task-pipeline-row"), false, "the old pipeline-only row is gone");
});

// ---- the press, as public/assistant.js wires it ------------------------------------------------
// THE PRESS AND ITS ONE REGISTRATION, read from the files the page loads: the task pipeline window left
// public/assistant.js for public/assistant/task-pipeline-window.js (queue row 1515), and the chip's capture listener
// travelled with it, so the slice and the count below name that file. `wired` is both files in page order, because
// the claim the count makes is that the PAGE registers this press exactly once, not that one file does.
const pipeWindow = readFileSync(new URL("../public/assistant/task-pipeline-window.js", import.meta.url), "utf8");
const wired = pipeWindow + "\n" + assistant;

const pressCode = sliceBetween(pipeWindow, 'const btn = e.target?.closest?.("[data-as-qinit]");', "const host = document.getElementById(PIPE_WINDOW_ID);");

test("the press is the pipeline chip's own shape: capture, one press, one window", () => {
  assert.match(pressCode, /e\.preventDefault\(\);/);
  assert.match(pressCode, /e\.stopPropagation\(\);/);
  // It sits in pipeWindowWire's capture block, beside the pipeline chip's own listener: the same registration shape,
  // with `true` as the third argument so the row body's console opener never sees the press. The count is scoped to
  // THIS chip's registration: since queue row 1243 the no-wave chip registers its own capture listener in the same
  // block, so counting every `true, );` in the slice counted a neighbour's registration as a duplicate of this one.
  const capture =
    /as\$\("assistant"\)\?\.addEventListener\(\s*"click",\s*\(e\) => \{\s*const btn = e\.target\?\.closest\?\.\("\[data-as-qinit\]"\);[\s\S]*?\},\s*true,\s*\);/g;
  assert.equal((wired.match(capture) || []).length, 1, "the listener is registered exactly once, in the capture phase");
});

test("a named id opens that card, the empty id opens the tab unfiltered", () => {
  assert.match(pressCode, /const id = String\(btn\.dataset\.asQinit \|\| ""\)\.trim\(\);/);
  assert.match(pressCode, /if \(id\) openInitiativeCard\(id\);/);
  assert.match(pressCode, /else openInitiativesTab\(\);/);
});

const tabCode = sliceBetween(assistant, "  function openInitiativesTab() {", "  function openInitiativeCard(id) {");

test("the unfiltered press raises the float and selects the Initiatives pane, scrolling and flashing nothing", () => {
  assert.match(tabCode, /if \(!state\.assistantOpen\) toggleAssistant\(true\);/);
  assert.match(tabCode, /setView\(\{ assistant: "initiatives" \}\)/);
  assert.match(tabCode, /renderAssistantInitiatives\(true\)/);
  // No landing, no flash: there is no card the reader chose, and a flash would point at work he did not pick.
  assert.ok(!tabCode.includes("initLandId"));
  assert.ok(!tabCode.includes("flashInitCard"));
});

test("the named press is still the chart chip's opener: that card unfolded, landed and flashed", () => {
  const cardCode = sliceBetween(assistant, "  function openInitiativeCard(id) {", "\n  // An assistant's NAME in the card");
  assert.match(cardCode, /initOpen\.add\(want\);/);
  assert.match(cardCode, /initLandId = want;/);
  assert.match(cardCode, /initLandAt = Date\.now\(\);/);
  assert.match(cardCode, /renderAssistantInitiatives\(true\);/);
});

// ---- the one-line rule, as the sheet states it -------------------------------------------------
const css = readStyleSheets();
const group = /\.as-qpane \.as-task-chips \{([^}]*)\}/.exec(css);
const inits = /\.as-qpane \.as-task-inits \{([^}]*)\}/.exec(css);
const pipeline = /\.as-qpane \.as-task-pipeline \{([^}]*)\}/.exec(css);
const chip = /\.as-qpane \.as-task-init \{([^}]*)\}/.exec(css);

test("the chip group never wraps internally, the initiative gives way first, and every chip ellipsises at a cap", () => {
  assert.ok(group && inits && pipeline && chip, "the sheet carries the rules this test measures");
  assert.match(group[1], /display: inline-flex/);
  assert.match(group[1], /min-width: 0/);
  assert.match(group[1], /flex: 0 1 auto/);
  assert.match(group[1], /overflow: hidden/);
  assert.match(inits[1], /display: inline-flex/);
  assert.match(inits[1], /min-width: 0/);
  assert.match(inits[1], /flex: 0 1 auto/);
  assert.match(inits[1], /overflow: hidden/);
  // The pipeline chip and its flow press keep their size; the initiative group is what gives way on a narrow line.
  assert.match(pipeline[1], /flex: none/);
  assert.match(chip[1], /white-space: nowrap/);
  assert.match(chip[1], /text-overflow: ellipsis/);
  assert.match(chip[1], /max-width: 150px/);
  assert.match(chip[1], /min-width: 0/);
});

test("the chips are the chart's palette, and the muted one is the panel's dim tone", () => {
  assert.match(chip[1], /color: #b9c6d8;/);
  assert.match(chip[1], /border: 1px solid #33465c;/);
  assert.match(css, /\.as-qpane \.as-task-init\.is-none \{[^}]*color: var\(--dimmer\)/);
});

test("a chip is a real control: a pointer, a hover and a visible keyboard ring", () => {
  assert.match(chip[1], /cursor: pointer;/);
  assert.match(css, /\.as-qpane \.as-task-init:hover \{/);
  assert.match(css, /\.as-qpane \.as-task-init:focus-visible \{ outline: 2px solid var\(--green\);/);
});
