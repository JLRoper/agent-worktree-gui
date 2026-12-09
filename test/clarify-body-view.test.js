// THE CLARIFY BODY AS THE CARD DRAWS IT (public/core/clarify-body-view.js), and the three card shapes the reader
// asked for: a wall folded with an explicit expand, a numbered list lifted to buttons, and a card with neither opened
// by a visibly labelled free-text box.
//
// THE HARD RULE: the stored question is never altered. The module's `plan` hands back `fullText` exactly as it
// arrived, the card draws that half in the DOM behind the control, and every count is a fact about the stored text.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const read = async (rel) => (await readFile(new URL(rel, import.meta.url), "utf8")).replace(/\r\n/g, "\n");

// The module attaches to a global object; a bare `window` is enough for it, exactly as test/clarify-cards.test.js
// loads a core module.
const core = async () => {
  globalThis.window = globalThis;
  new Function(await read("../public/core/clarify-body-view.js"))();
  return globalThis.wtClarifyBodyView;
};

// The note the reader's screenshot showed repeated: the SAME text with a plain hyphen where the gateway's own note
// carries a long dash, so this fixture is written here and not copied from the shipped instruction.
const NOTE =
  "Note: this gateway build delivers a clarify question. If you need a decision from the reader, call the clarify tool with your question and the choices you would accept, and wait - the answer comes back into this same turn. Do not end your turn on the question in prose: that stops the run with the work unfinished. If the decision needs the reader to look at something, pass it as links ... a bare path or URL in the question text is linked too.";

test("a wall of one sentence repeated folds to one copy plus its count, and the stored text is untouched", async () => {
  const V = await core();
  const wall = Array(30).fill(NOTE).join(" ");
  const plan = V.plan(wall);
  assert.equal(plan.chars, wall.length);
  assert.equal(plan.fullText, wall, "the stored string comes back byte for byte");
  assert.equal(plan.total, 1, "one line, whatever it repeats");
  assert.equal(plan.squeezed, 29, "29 copies were folded away");
  assert.equal(plan.control, true, "a wall gets the control even when it is one line");
  assert.equal((plan.collapsedText.match(/Note: this gateway build/g) || []).length, 1, "the sentence is drawn once");
  assert.match(plan.collapsedText, /x30$/, "and the count is on it");
});

test("identical consecutive lines each fold to one with a count, and a blank line does not join them", async () => {
  const V = await core();
  const plan = V.plan(["the same paragraph", "the same paragraph", "the same paragraph", "", "a different one"].join("\n"));
  assert.equal(plan.total, 2, "two distinct blocks are drawn");
  assert.equal(plan.squeezed, 2);
  assert.equal(plan.blocks[0].text, "the same paragraph");
  assert.equal(plan.blocks[0].count, 3);
  assert.equal(plan.blocks[1].text, "a different one");
});

test("an ordinary question plans to itself: one block, no count, no control", async () => {
  const V = await core();
  const plan = V.plan("Which side first?");
  assert.equal(plan.squeezed, 0);
  assert.equal(plan.control, false, "no bar on a card that needs none");
  assert.equal(plan.collapsedText, "Which side first?");
});

test("a long body keeps its first three blocks and the rest behind the control", async () => {
  const V = await core();
  const text = ["one", "two", "three", "four", "five"].join("\n");
  const plan = V.plan(text);
  assert.equal(plan.total, 5);
  assert.equal(plan.kept, 3);
  assert.equal(plan.hidden, 2);
  assert.equal(plan.control, true);
  assert.equal(plan.collapsedText, "one\ntwo\nthree");
});

test("prose with no repeat is returned unchanged, and a repeated sentence below the floor is left alone", async () => {
  const V = await core();
  const prose = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} says something different from its neighbour.`).join(" ");
  assert.equal(V.plan(prose).collapsedText, prose);
  assert.equal(V.plan(prose).squeezed, 0);
  assert.equal(V.squeezeSentences("yes. yes. yes."), "yes. yes. yes.", "a short repeat is not the wall this folds");
});

// ---- the card -----------------------------------------------------------------------------------------------------
const page = async () => read("../public/app.js");

async function card(question, { open = false, typed = true } = {}) {
  const V = await core();
  globalThis.wtClarifyBodyView = V;
  const source = await page();
  const dom = await read("../public/core/dom-format.js");
  const body = [
    sliceBetween(dom, "const esc = (s) =>", "\n// A path as a card"),
    sliceBetween(dom, "const OUT_URL_RE", "\nfunction fmtBytes"),
    sliceBetween(source, "const browserName =", "function paintQLook"),
    sliceBetween(source, "function questionLinks(q) {", "function questionPrompt("),
    sliceBetween(source, "const RECOMMENDED_RE", "// ---- the question box's look (Settings > Display)"),
    sliceBetween(source, 'function questionPrompt(turn, copy = "")', '// "~49m left"'),
    sliceBetween(source, "function fmtLeft(ms) {", "\n// One clock for the page"),
  ].join("\n");
  const build = new Function(
    "turnLive", "questionInFlight", "qLookState", "questionPicks", "questionDrafts", "questionBrowser", "questionMoreOpen",
    `${body}\nreturn { questionPrompt };`,
  );
  const turn = {
    id: "turn-fold",
    thread: "wtgui-clarify-fold",
    status: "running",
    questionDone: null,
    question: { requestId: "p-fold", ...question },
  };
  const more = new Set(open ? ["turn-fold"] : []);
  return build(() => true, () => null, { typed }, new Map(), new Map(), null, more).questionPrompt(turn);
}

const choicesOf = (html) => html.match(/<button type="button" class="tq-choice[^"]*"[^>]*>/g) || [];

test("the wall is drawn once with a count, and the expand control carries the stored text", async () => {
  const wall = Array(30).fill(NOTE).join(" ");
  const html = await card({ question: wall });
  assert.match(html, /<div class="tq-question" data-qbody>/, "a folded body is not a scroll box");
  assert.match(html, /data-qcollapsed>/, "the folded half is drawn");
  assert.match(html, /data-qfull hidden>/, "the stored half is in the DOM, hidden, so the control can swap it");
  const halves = html.split("data-qfull");
  assert.equal((halves[0].match(/Note: this gateway build delivers/g) || []).length, 1, "the folded half draws the sentence once");
  assert.equal((halves[1].match(/Note: this gateway build delivers/g) || []).length, 30, "the stored half holds every copy");
  assert.match(html, /class="tq-dup mono"[^>]*>x 30</, "the count is on the block");
  assert.match(html, /13,379 characters · 29 repeats collapsed/, "the bar says what the stored body was and what was folded");
  assert.match(html, />Show the rest</);
});

test("expanding swaps the halves and shows the stored text whole", async () => {
  const wall = Array(30).fill(NOTE).join(" ");
  const html = await card({ question: wall }, { open: true });
  assert.match(html, /data-qcollapsed hidden>/, "the folded half goes away");
  assert.match(html, /data-qfull>/, "the stored half is shown");
  assert.equal((html.split("data-qfull")[1].match(/Note: this gateway build delivers/g) || []).length, 30, "every stored copy is selectable");
  assert.match(html, />Show less</);
});

test("a choice-less prompt that ends in a numbered list draws those numbers as lettered buttons", async () => {
  const html = await card({
    question: "Which next step do you want? 1. Land the fix 2. Add the ignore rule 3. Delete the branch",
    choices: [],
    lifted: {
      head: "Which next step do you want?",
      options: ["Land the fix", "Add the ignore rule", "Delete the branch"],
      letters: ["A", "B", "C"],
    },
  });
  const buttons = choicesOf(html);
  assert.equal(buttons.length, 4, "three lifted options plus the no-preference answer");
  assert.match(html, /data-qvalue="Land the fix"/);
  assert.match(html, /data-qletter="A"/);
  assert.match(html, /class="tq-letter mono"[^>]*>A</, "the room's letter is drawn on the option");
  assert.match(html, /Which next step do you want\?/, "the head is the question");
  assert.doesNotMatch(html, /1\. Land the fix/, "the list is the buttons, not a second copy");
  assert.doesNotMatch(html, /data-qfree/, "a lifted card is not a free-text card");
});

test("a card with neither choices nor a liftable list opens with a visible free-text label", async () => {
  const html = await card({ question: "What should I do next?", choices: [] });
  assert.equal(choicesOf(html).length, 0, "nothing to press");
  assert.match(html, /class="tq-free" data-qfree/, "the box is labelled in the card, not only in a placeholder");
  assert.match(html, /no choices were offered on this card: type your answer below, then press Send answer/);
  assert.match(html, /<textarea class="tq-other is-free"[^>]*placeholder="type your answer"/);
  assert.match(html, /aria-label="type your answer, then press Send answer"/);
});

test("a second bad ask draws its warning on the card even when there is no choice strip to carry it", async () => {
  const html = await card({
    question: "What now?",
    choices: [],
    shape: { ok: false, count: 0, kinds: [], missing: ["finish", "deeper", "route", "ask"], repeated: [], ordered: true, warning: "shape warning: this ask broke the rule twice" },
  });
  assert.match(html, /class="tq-shape is-warning" data-q-warning/, "the warning is its own row");
  assert.match(html, /shape warning: this ask broke the rule twice/);
  assert.doesNotMatch(html, /data-q-shape/, "there are no choices, so there is no strip to short-read");
});
