// "Doesn't matter" is its own answer: drawn last, posted verbatim, recorded verbatim, and never read as deny.
//
// Row #833: a reader who has no preference between a clarify card's offered directions needs one answer that says
// so. It is not a reuse of a proposed label and not a denial - `deny` still means deny on a permission box - so this
// file drives the shipped card renderer and answer path with the no-preference value and watches what goes out.
//
// WHAT IT PINS
//
//   1. the browser's spelling and the server's spelling are the SAME string;
//   2. the card draws it LAST, in its own shape, only when there are choices to have no preference about;
//   3. pressing it posts the literal value to /api/jobs/answer - no `choice`, no `deny`;
//   4. the clarify history records that value verbatim;
//   5. a delivery that becomes a new turn tells the run the answer carries no preference.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { NO_PREFERENCE, answerTurnText } from "../lib/clarify-answer.js";
import { Jobs } from "../lib/jobs.js";
import { sliceBetween } from "../tools/panel-testkit.mjs";

await import("../public/core/clarify-choice.js");
const choice = globalThis.wtClarifyChoice;

const page = async () => (await readFile(new URL("../public/app.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");

// The shipped question row, built from the shipped source against a parked turn. Only the page's free variables are
// supplied: the reader's picks and drafts, the question clock and the turn's liveness (the harness pattern
// test/clarify-question-link.test.js uses).
async function card(choices, { multiSelect = false, live = true } = {}) {
  const source = await page();
  const dom = await readFile(new URL("../public/core/dom-format.js", import.meta.url), "utf8");
  const sourceText = [
    sliceBetween(dom, "const esc = (s) =>", "\n// A path as a card"),
    sliceBetween(dom, "const OUT_URL_RE", "\nfunction fmtBytes"),
    sliceBetween(source, "const browserName =", "function paintQLook"),
    sliceBetween(source, "function questionLinks(q) {", "function questionPrompt("),
    sliceBetween(source, "const RECOMMENDED_RE", "// ---- the question box's look (Settings > Display)"),
    sliceBetween(source, 'function questionPrompt(turn, copy = "")', '// "~49m left"'),
  ].join("\n");
  const build = new Function(
    "turnLive",
    "questionInFlight",
    "qLookState",
    "fmtLeft",
    "questionPicks",
    "questionDrafts",
    "questionBrowser",
    `${sourceText}\nreturn { questionPrompt };`,
  );
  const turn = {
    id: "turn-no-pref",
    thread: "wtgui-clarify-no-pref",
    status: "running",
    questionDone: null,
    question: { question: "Which direction should this take?", choices, requestId: "p-no-pref", multiSelect },
  };
  return build(
    () => live,
    () => null,
    { typed: false },
    () => "10m",
    new Map(),
    new Map(),
    null,
  ).questionPrompt(turn);
}

test("the page and the server spell the no-preference answer the same way", () => {
  assert.equal(choice.NO_PREFERENCE, NO_PREFERENCE, "one answer, two halves");
  assert.equal(NO_PREFERENCE, "Doesn't matter", "the literal label");
  assert.notEqual(NO_PREFERENCE.toLowerCase(), "deny", "it is not a denial");
  assert.equal(choice.isNoPreference(NO_PREFERENCE), true);
  assert.equal(choice.isNoPreference([NO_PREFERENCE]), true, "a one-item multi-select answer reads the same");
  assert.equal(choice.isNoPreference(["x", NO_PREFERENCE]), false, "a mixed multi-select answer is not the no-preference answer");
  assert.equal(choice.isNoPreference("deny"), false, "deny is a different answer");
});

test("the card draws it last, in its own shape, after every offered direction", async () => {
  const html = await card(["Finish: land it (Recommended)", "Ask: keep going"]);
  const block = /<div class="tq-choices[^"]*">([\s\S]*?)<\/div>/.exec(html);
  assert.ok(block, "the choices block is drawn");
  const values = [...block[1].matchAll(/data-qvalue="([^"]*)"/g)].map((m) => m[1].replace(/&#39;/g, "'"));
  assert.deepEqual(values, ["Finish: land it (Recommended)", "Ask: keep going", NO_PREFERENCE], "the no-preference answer is last");
  assert.match(block[1], /class="tq-choice is-any"/, "and has its own dashed shape");
  assert.doesNotMatch(block[1], /data-qvalue="deny"/, "it reuses no approval choice");
  assert.match(block[1], /data-qanswer="turn-no-pref"/, "it answers the same turn a direction does");
});

test("a multi-select question gets the same last answer, and a free-text one gets none", async () => {
  const multi = await card(["a", "b"], { multiSelect: true });
  const block = /<div class="tq-choices[^"]*">([\s\S]*?)<\/div>/.exec(multi)[1];
  const last = [...block.matchAll(/data-qvalue="([^"]*)"/g)].map((m) => m[1].replace(/&#39;/g, "'")).at(-1);
  assert.equal(last, NO_PREFERENCE, "drawn last on a multi-select card");
  assert.match(block, /class="tq-choice is-any"/, "still its own shape");

  const free = await card([]);
  assert.doesNotMatch(free, /Doesn't matter/, "a question with no choices has nothing to have no preference about");
});

test("pressing it posts its own value to the answer route, with no approval choice", async () => {
  const source = await page();
  const body = sliceBetween(source, "async function answerRunQuestion(", "\nasync function askOwnerQuestion(");
  const calls = [];
  const apiFetch = async (url, opts) => {
    const sent = JSON.parse(opts.body);
    calls.push({ url, body: sent });
    return { ok: true, json: async () => ({ ok: true, answer: sent.answer }) };
  };
  const build = new Function(
    "questionFlights",
    "questionFlightKey",
    "paintQuestionFlight",
    "apiFetch",
    "questionCardsFor",
    "showBanner",
    "forgetQuestionScratch",
    "applyQuestionAnswered",
    `${body}\nreturn { answerRunQuestion };`,
  );
  const cleared = [];
  await build(
    new Map(),
    (turn, request) => `${turn}:${request || ""}`,
    () => {},
    apiFetch,
    () => new Set(),
    () => {},
    (turn) => cleared.push(turn),
    () => {},
  ).answerRunQuestion("turn-no-pref", NO_PREFERENCE, "p-no-pref", null);

  assert.equal(calls.length, 1, "one press, one answer");
  assert.equal(calls[0].url, "/api/jobs/answer", "the clarify answer route, not the approval route");
  assert.equal(calls[0].body.answer, NO_PREFERENCE, "the literal value is posted");
  assert.equal("choice" in calls[0].body, false, "there is no approval choice field to read as deny");
  assert.equal(calls[0].body.answer, "Doesn't matter");
  assert.deepEqual(cleared, ["turn-no-pref"], "the card is cleared on the ok answer");
});

test("the clarify history records the choice verbatim", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-no-pref-"));
  try {
    const jobs = new Jobs({
      config: { jobsFile: path.join(dir, "jobs.json"), clarifyHistoryFile: path.join(dir, "clarify-history.json") },
      onEvent: () => {},
      onLog: () => {},
    });
    const j = {
      id: "job-no-pref",
      runId: "run-1",
      thread: "wtgui-worker-1",
      status: "running",
      startedAt: new Date().toISOString(),
      endedAt: null,
      lines: [],
      title: "A parked question",
      question: null,
    };
    jobs.jobs.set(j.id, j);
    jobs.consume(j, {
      event: "clarify.request",
      prompt_id: "p-no-pref",
      question: "Which direction should this take?",
      choices: ["Finish: land it (Recommended)", "Ask: keep going"],
      timeout_s: 300,
    });
    const row = jobs.clarifyHistory.list().entries[0];
    jobs.noteAnswered(j, NO_PREFERENCE, { by: "reader", key: row.key });
    const answered = jobs.clarifyHistory.list().entries.find((e) => e.key === row.key);
    assert.equal(answered.status, "answered");
    assert.equal(answered.answer, NO_PREFERENCE, "stored exactly as the reader's choice, not reworded");
    assert.notEqual(answered.answer.toLowerCase(), "deny", "and not as a denial");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a new turn is told the answer carries no preference, with the choice still quoted verbatim", () => {
  const text = answerTurnText({ question: { question: "Which direction should this take?" } }, NO_PREFERENCE);
  assert.match(text, /answer: Doesn't matter/, "the transcript value is the choice verbatim");
  assert.match(text, /no preference between the offered choices/, "the run is told what that answer means");
  assert.match(text, /pick whichever one you judge best and carry on/, "and that it should decide rather than stop");
  assert.doesNotMatch(answerTurnText({ question: {} }, "deny"), /no preference/, "a real deny reads as a deny, not as this");
});
