// A WORKER'S QUESTION IS DRAWN AND STORED BOUNDED, AND A CUT ONE SAYS SO.
//
// The defect this pins was read off the board: a run that loops one question raised a clarify prompt with the same
// paragraph repeated until it filled the card, and nothing in the panel bounded a WORKER's text. ASK_TEXT_CAP
// (lib/assistant/config.js) guards only what the ASSISTANT writes, so the worker's question arrived in lib/jobs.js and
// was stored exactly as raised: the card drew it whole (public/app.js `questionPrompt`), the history row kept it whole
// (lib/clarify-history.js) and the owner ask quoted it whole (lib/clarify-owner.js). The card below it, its choices
// and its answer row were past a wall of text a reader could not get around.
//
// What this file proves, against the SHIPPED renderer and the SHIPPED store:
//
//   1. a 200,000 character question is stored at 8,000, the cut is recorded by count, the card draws a bounded body
//      with a count and a control for the rest, and its choices and answer row are still drawn and live;
//   2. an ordinary question draws exactly the card it drew before: no bar, no count, no scroll class;
//   3. the stored history row is bounded, with the counts on the question record;
//   4. the owner ask quotes the bounded text and names the cut instead of claiming a verbatim quote of text the panel
//      did not keep.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ASK_TEXT_CAP } from "../lib/assistant/config.js";
import { QUESTION_TEXT_CAP, boundQuestion, groupDigits, questionCutLine } from "../lib/clarify-body.js";
import { ownerAskMessage } from "../lib/clarify-owner.js";
import { Jobs } from "../lib/jobs.js";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const page = async () => (await readFile(new URL("../public/app.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");

// The shipped renderer, sliced out of public/app.js with only the reader's own card state handed in, the way
// test/clarify-card-clock.test.js and test/clarify-ask-owner.test.js slice it.
async function card(question, { open = false } = {}) {
  const source = await page();
  const dom = await readFile(new URL("../public/core/dom-format.js", import.meta.url), "utf8");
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
    id: "turn-bound",
    thread: "wtgui-clarify-bound",
    status: "running",
    questionDone: null,
    question: { requestId: "p-bound", question: "Which side first?", choices: ["QA", "prod"], ...question },
  };
  const more = new Set(open ? ["turn-bound"] : []);
  return build(() => true, () => null, { typed: true }, new Map(), new Map(), null, more).questionPrompt(turn);
}

const choicesOf = (html) => html.match(/<button type="button" class="tq-choice[^"]*"[^>]*>/g) || [];

// ---- 1. the store bound is one number, shared with the assistant's own ask --------------------------------------

test("the question bound is the same 8000 ASK_TEXT_CAP guards the assistant's ask with", () => {
  assert.equal(QUESTION_TEXT_CAP, ASK_TEXT_CAP, "one number, so the two surfaces cannot drift");
  assert.equal(QUESTION_TEXT_CAP, 8000);
});

test("boundQuestion keeps an ordinary body whole and reports no cut", () => {
  const out = boundQuestion("Which side first?");
  assert.equal(out.text, "Which side first?");
  assert.equal(out.cut, 0);
  assert.equal(out.chars, 17);
});

test("boundQuestion cuts at the cap and counts what it dropped, so the cut is a fact and not a guess", () => {
  const out = boundQuestion("x".repeat(200_000));
  assert.equal(out.text.length, 8000);
  assert.equal(out.chars, 200_000);
  assert.equal(out.cut, 192_000);
  assert.equal(groupDigits(192_000), "192,000");
  assert.equal(questionCutLine({ chars: 200_000, kept: 8000 }), "cut at 8,000 characters: 192,000 of 200,000 characters are not shown");
  assert.equal(questionCutLine({ chars: 17, kept: 17 }), "", "nothing to say about a body that was not cut");
});

// ---- 2. the card ------------------------------------------------------------------------------------------------

test("a 200,000 character question draws a bounded card, names the cut, and keeps its choices and answer row live", async () => {
  const html = await card({ question: "x".repeat(8000), questionChars: 200_000, questionCut: 192_000 });
  assert.match(html, /<div class="tq-question is-bounded" data-qbody>/, "the body is drawn in its own scroll box");
  assert.match(html, /<span class="tq-qcount" data-qcount>200,000 characters<\/span>/, "the card counts what the run raised");
  assert.match(html, /data-qmore="turn-bound"/, "the control for the rest is on the card");
  assert.match(html, />Show the rest</);
  assert.match(html, /cut at 8,000 characters: 192,000 are not shown/, "the cut is named by count, not dropped quietly");
  assert.match(html, /data-qcut/, "and it is its own row, so a reader cannot miss it");
  // The choices are drawn, enabled, and carry the values the gateway offered.
  const choices = choicesOf(html);
  assert.equal(choices.length, 3, "two directions and the no-preference answer");
  for (const btn of choices) assert.doesNotMatch(btn, / disabled/, `a bounded body must not disable an answer: ${btn}`);
  assert.match(html, /data-qvalue="QA"/);
  // The answer row is drawn and live: a typed answer is still offered under the question.
  assert.match(html, /<textarea class="tq-other"[^>]*data-qother="turn-bound"/);
  assert.match(html, /class="tq-send"/);
});

test("opening the rest keeps the count, drops the scroll bound, and offers the fold back", async () => {
  const html = await card({ question: "x".repeat(8000), questionChars: 200_000, questionCut: 192_000 }, { open: true });
  assert.match(html, /<div class="tq-question" data-qbody>/, "an opened body is not bounded");
  assert.match(html, />Show less</);
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, /200,000 characters/);
  assert.match(html, /cut at 8,000 characters: 192,000 are not shown/);
});

test("an ordinary question renders exactly as it did: no bar, no count, no scroll class", async () => {
  const html = await card({});
  assert.match(html, /<div class="tq-question">Which side first\?<\/div>/, "the same element, with no extra attribute");
  assert.doesNotMatch(html, /tq-qbar|tq-qcount|data-qmore|is-bounded|tq-cut/);
  assert.equal(choicesOf(html).length, 3, "the choices are untouched");
});

test("a question under the bound but over the long threshold is bounded without inventing a cut", async () => {
  const html = await card({ question: "y".repeat(1200), questionChars: 1200, questionCut: 0 });
  assert.match(html, /<div class="tq-question is-bounded" data-qbody>/);
  assert.match(html, />1,200 characters</);
  assert.doesNotMatch(html, /data-qcut|cut at/, "nothing was cut, so nothing claims a cut");
});

test("the stylesheet gives the bounded body a max height with its own scroll, and the dead card the same bound", async () => {
  const css = await readFile(new URL("../public/console-turns.css", import.meta.url), "utf8");
  assert.match(css, /\.tq-question\.is-bounded \{[^}]*max-height:[^}]*overflow-y:\s*auto/, "the body scrolls inside its box");
  assert.match(css, /\.tqd-question \{[^}]*max-height:[^}]*overflow-y:\s*auto/, "a closed trace is bounded too");
});

// ---- 3. the store and the history -------------------------------------------------------------------------------

function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-question-bound-"));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

function store(t) {
  return new Jobs({
    config: { jobsFile: path.join(t.dir, "jobs.json"), clarifyHistoryFile: path.join(t.dir, "clarify-history.json") },
    onLog: () => {},
  });
}

function job(id) {
  return {
    id,
    runId: `run-${id}`,
    thread: `thread-${id}`,
    status: "running",
    startedAt: new Date().toISOString(),
    endedAt: null,
    lines: [],
    title: "a looping question",
    worktree: "questionClamp",
    assistantId: "assistant-2",
    question: null,
  };
}

test("a worker's 200,000 character question is stored at 8000, and the history row is bounded by the same seam", () => {
  const t = tempDir();
  try {
    const jobs = store(t);
    const j = job("job-bound");
    jobs.jobs.set(j.id, j);
    const raised = "ab".repeat(100_000);
    assert.equal(raised.length, 200_000);
    jobs.consume(j, { event: "clarify.request", prompt_id: "prompt-bound", question: raised, choices: ["a", "b"], timeout_s: 900 });

    assert.equal(j.question.question.length, QUESTION_TEXT_CAP, "the panel keeps at most its own cap");
    assert.equal(j.question.question, raised.slice(0, QUESTION_TEXT_CAP), "and keeps the first characters, not a summary");
    assert.equal(j.question.questionChars, 200_000, "what the run raised is recorded");
    assert.equal(j.question.questionCut, 192_000, "and so is what the bound dropped");

    const row = jobs.clarifyHistory.list().entries[0];
    assert.equal(row.question.length, QUESTION_TEXT_CAP, "the durable history cannot outgrow the card");
    assert.equal(row.key, j.question.key, "it is the same question, stored once");
  } finally {
    t.done();
  }
});

test("closing a cut card keeps the counts on the trace, so the dead card can say the same thing", () => {
  const t = tempDir();
  try {
    const jobs = store(t);
    const j = job("job-closed-bound");
    jobs.jobs.set(j.id, j);
    jobs.consume(j, { event: "clarify.request", prompt_id: "prompt-closed", question: "z".repeat(200_000), choices: ["a"], timeout_s: 900 });
    j.status = "cancelled";
    const done = jobs.closeQuestion(j, {});
    assert.equal(done.question.length, QUESTION_TEXT_CAP);
    assert.equal(done.questionChars, 200_000);
    assert.equal(done.questionCut, 192_000);
  } finally {
    t.done();
  }
});

// ---- 4. the owner ask -------------------------------------------------------------------------------------------

test("the owner ask quotes the bounded text the card carries, and names the cut", () => {
  const t = tempDir();
  try {
    const jobs = store(t);
    jobs.clarifyOwnerFor = () => ({ ownerId: "assistant-2", ownerName: "Assistant #2", offered: true });
    const j = job("job-owner-bound");
    jobs.jobs.set(j.id, j);
    jobs.consume(j, { event: "clarify.request", prompt_id: "prompt-owner", question: "x".repeat(200_000), choices: ["a (Recommended)", "b"], timeout_s: 900 });

    const out = jobs.askOwner(j.id);
    assert.equal(out.ok, true, out.error || "the card is handed on");
    assert.ok(out.message.includes(`"${"x".repeat(QUESTION_TEXT_CAP)}"`), "the owner reads the string the card carries");
    assert.equal(out.message.includes("x".repeat(QUESTION_TEXT_CAP + 1)), false, "and not one character more than the panel kept");
    assert.match(out.message, /Question, as the card carries it \(cut at 8,000 characters: 192,000 of 200,000 are not shown\)/);
    assert.doesNotMatch(out.message, /Question, verbatim/, "verbatim is not claimed over a body the panel cut");
  } finally {
    t.done();
  }
});

test("an ordinary question still reaches its owner verbatim, with no cut note", () => {
  const message = ownerAskMessage({ jobId: "job-1", question: "Which summary do you want?", choices: ["a", "b"] });
  assert.match(message, /Question, verbatim: "Which summary do you want\?"/);
  assert.doesNotMatch(message, /cut at|as the card carries it/);
});
