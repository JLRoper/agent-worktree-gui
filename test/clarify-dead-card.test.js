// THE CLOSED CARD A TURN THAT ENDED LEAVES BEHIND, AND THE ONE PRESS IT STILL OFFERS.
//
// A question record can outlive the run that raised it. `turnLive` gives a terminal status the last word (done,
// failed, cancelled) and that gate stays: a leftover record must not make a settled run read "running" again. What
// was wrong was the HIDING: `questionPrompt` returned "" for that turn, so the card vanished while the header's
// Clarify list and the console trace still named the ask, and the reader had nothing to act on.
//
// The card now draws what the record holds, dead and unanswerable, and carries the history's one re-ask control. These
// tests pin the four states the row names, using the SHIPPED renderer sliced out of public/app.js and the SHIPPED
// route from routes/clarify-history.js - no copy of either:
//
//   1. a terminal turn with an open question draws the closed card, with the reason and no live control;
//   2. a live turn's card is exactly the card it always was;
//   3. a questionDone turn still draws nothing here (`questionAnswered` owns its one line);
//   4. the re-ask from the card carries the STORED question byte for byte, and the request names the record only -
//      never a copy of the popup's 400-character display line.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";
import { ClarifyHistory, reaskText } from "../lib/clarify-history.js";
import { createClarifyHistoryRoutes } from "../routes/clarify-history.js";

const iso = (ms) => new Date(ms).toISOString();
const NOW = Date.UTC(2026, 0, 2, 12);

// A question longer than the popup's 400-character line, with newlines and a fence: the shape that proves the card's
// press quotes the record and not the one-line drawing.
const LONG = [
  "The turnover branch is two commits ahead of main and the pair of docs pages I drafted are not in either of them.",
  "",
  "Here is the block I mean (it is inside the tree, at docs/reports/plan.html):",
  "",
  "```",
  "<h1>the plan</h1>",
  "```",
  "",
  "Should the next turn land the docs pair on this branch before the PR, or wait for the render to catch up with",
  "main so the PR reads one commit instead of three? I have the branch checked out and the tree is clean.",
].join("\n");
const CHOICES = ["land the docs pair first", "wait for the render to catch up", "land it as it is"];
const KEY = "clarify:job-1:prompt-1";

async function card(turn, { typed = false } = {}) {
  const page = (await readFile(new URL("../public/app.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const scaffold = (await readFile(new URL("../public/board-scaffold.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const dom = await readFile(new URL("../public/core/dom-format.js", import.meta.url), "utf8");
  const source = [
    sliceBetween(dom, "const esc = (s) =>", "\n// A path as a card"),
    sliceBetween(dom, "const OUT_URL_RE", "\nfunction fmtBytes"),
    sliceBetween(scaffold, "const LIVE_STATUS", "// An approval is only a question while"),
    sliceBetween(page, "const browserName =", "function paintQLook"),
    sliceBetween(page, "function questionLinks(q) {", "function questionPrompt("),
    sliceBetween(page, "const RECOMMENDED_RE", "// ---- the question box's look (Settings > Display)"),
    sliceBetween(page, 'function questionPrompt(turn, copy = "")', '// "~49m left"'),
    sliceBetween(page, "function fmtLeft(ms) {", "\n// One clock for the page"),
    sliceBetween(page, "function fmtClock(iso) {", "// A question that has just parked"),
  ].join("\n");
  const build = new Function(
    "questionInFlight",
    "qLookState",
    "questionPicks",
    "questionDrafts",
    "questionBrowser",
    `${source}\nreturn { questionPrompt };`,
  );
  return build(
    () => null,
    { typed },
    new Map(),
    new Map(),
    null,
  ).questionPrompt(turn);
}

const openQuestion = (over = {}) => ({
  key: KEY,
  requestId: "prompt-1",
  question: "Which side first?",
  choices: ["QA", "prod"],
  at: iso(NOW),
  ...over,
});

// ---- 1. the terminal turn draws the closed card ------------------------------------------------
test("a terminal turn with an open question draws a CLOSED card, with the reason and no live control", async () => {
  const html = await card({
    id: "turn-dead",
    status: "done",
    endedAt: iso(NOW + 60_000),
    questionDone: null,
    question: openQuestion(),
  }, { typed: true });

  assert.match(html, /class="turn-question-done is-closed is-ended"/, "the card is the dead trace, not a live box");
  assert.match(html, /the turn ended \(done\) while this question was open/, "the reason is said plainly");
  assert.match(html, /nothing was sent/, "and it says the question was not answered");
  assert.match(html, /Which side first\?/, "the question the reader was asked is still there");
  assert.match(html, /class="tqd-choice"[^>]*>QA</, "the choices are drawn as the trace they are");
  assert.match(html, /data-qreask="clarify:job-1:prompt-1"/, "the history's re-ask is the one control it carries");
  assert.match(html, /↻ Re-ask this question/, "with the popup's own words");

  assert.doesNotMatch(html, /data-qanswer=/, "no choice can be answered from a dead card");
  assert.doesNotMatch(html, /data-qsend=/, "no answer can be sent");
  assert.doesNotMatch(html, /data-qpick=/, "no check box is drawn");
  assert.doesNotMatch(html, /<textarea/, "no typed answer is offered");
  assert.doesNotMatch(html, /data-qowner=/, "no hand-off is offered");
  assert.doesNotMatch(html, /data-q-clock/, "no live countdown runs on a wait that is over");
  assert.doesNotMatch(html, /class="turn-question"/, "it is not the live card");
});

// ---- 2. the live turn is the card it always was ------------------------------------------------
test("a live turn's card is unchanged: the same box, the same controls, the same head", async () => {
  const html = await card({
    id: "turn-live",
    status: "running",
    questionDone: null,
    question: openQuestion(),
  }, { typed: true });

  assert.match(html, /class="turn-question/, "the live box is drawn");
  assert.match(html, /waiting on you/, "with its own head");
  assert.match(html, /data-qanswer="turn-live"[^>]*data-qvalue="QA"/, "the choices are answerable buttons");
  assert.match(html, /data-qsend="turn-live"/, "the send control is there");
  assert.match(html, /<textarea class="tq-other" data-qother="turn-live"/, "and the typed answer stays");
  assert.match(html, /class="tq-choice/, "the choice controls are the live card's own");
  assert.doesNotMatch(html, /turn-question-done/, "and the dead trace is not drawn over it");
  assert.doesNotMatch(html, /data-qreask=/, "nor is the missed-question re-ask");
});

// ---- 3. questionDone still draws nothing -------------------------------------------------------
test("a questionDone turn draws nothing from questionPrompt, dead or live", async () => {
  const html = await card({
    id: "turn-done",
    status: "done",
    questionDone: { answer: "prod", at: iso(NOW + 30_000), key: KEY },
    question: openQuestion(),
  });
  assert.equal(html, "", "a settled question is questionAnswered's one line, never a card here");
});

// ---- 4. the card's press carries the STORED question -------------------------------------------
function routeHarness({ status = "done", open = true } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-dead-card-"));
  const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json") });
  store.ask({
    key: KEY,
    requestId: "prompt-1",
    jobId: "job-1",
    thread: "thread-1",
    agent: "agent 1",
    tree: "tree-1",
    question: LONG,
    choices: CHOICES,
    askedAt: iso(NOW),
  });
  if (!open) store.closed(KEY, { why: "the turn ended", at: iso(NOW + 60_000) });
  const sent = [];
  const answers = [];
  // A parked job carries the question it is parked on, and the read checks that (lib/clarify-history.js
  // `resolveCard`): a live turn whose record lost the question is a leftover, not a wait.
  const parked = { id: "job-1", status, question: { key: KEY, requestId: "prompt-1" } };
  const jobs = {
    clarifyHistory: store,
    list: () => [parked],
    get: (id) => (String(id) === "job-1" ? parked : null),
    firstOfThread: (thread) => (String(thread) === "thread-1" ? { id: "job-1", thread } : null),
    busyFor: () => ({ held: false }),
    onLog: () => {},
  };
  const routes = createClarifyHistoryRoutes({
    jobs,
    sendJson: (res, code, body) => answers.push({ code, body }),
    readBody: async (req) => req.__body || {},
    authorised: () => true,
    config: {},
    now: () => NOW,
    sendReask: async ({ entry, text, thread }) => {
      sent.push({ entry, text, thread });
      return { ok: true, job: { id: "job-reask-1", thread }, at: iso(NOW + 90_000) };
    },
  });
  const call = async (body) => {
    await routes({ method: "POST", url: "/api/clarify/reask", __body: body }, {}, "/api/clarify/reask", new URL("http://127.0.0.1/api/clarify/reask"));
    return answers[answers.length - 1];
  };
  return { store, sent, call, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("the card's re-ask names the record, and the send carries the stored question byte for byte", async () => {
  const h = routeHarness();
  try {
    // The store row is still open; the asking turn is done. This is the leftover the card is drawn from.
    assert.equal(h.store.find(KEY).status, "open");
    const out = await h.call({ key: KEY });
    assert.equal(out.code, 202, JSON.stringify(out.body));
    assert.equal(out.body.ok, true);
    assert.equal(h.sent.length, 1, "one press, one send");
    assert.equal(h.sent[0].thread, "thread-1", "into the thread that asked the question");
    assert.equal(h.sent[0].text, reaskText(h.store.find(KEY)), "the body is built from the record, not the card");
    assert.ok(h.sent[0].text.includes(LONG), "the whole stored question, newlines and all");
    for (const c of CHOICES) assert.ok(h.sent[0].text.includes(c), `the choice ${JSON.stringify(c)} rides with it`);
    assert.equal(h.store.find(KEY).status, "closed", "the stale open row is closed with the turn it outlived");
    assert.equal(h.store.find(KEY).closedWhy, "the turn ended", "and says the reason the card gives");
  } finally {
    h.done();
  }
});

test("an open row whose asking turn is still live keeps the refusal: a real wait is not a miss", async () => {
  const h = routeHarness({ status: "running" });
  try {
    const out = await h.call({ key: KEY });
    assert.equal(out.code, 400, JSON.stringify(out.body));
    assert.equal(out.body.code, "open");
    assert.equal(h.sent.length, 0, "nothing is sent while the turn can still take the answer");
    assert.equal(h.store.find(KEY).status, "open", "and the row is left alone");
  } finally {
    h.done();
  }
});

test("the press on the card is wired to the history's one re-ask function, by the recorded key", async () => {
  const page = (await readFile(new URL("../public/app.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const branch = sliceBetween(
    page,
    'const qReask = e.target.closest && e.target.closest("[data-qreask]");',
    "const qChoice = e.target.closest",
  );
  assert.match(branch, /clarifyHistoryReask\(qReask\.dataset\.qreask, qReask\)/, "the card's press runs the popup's function");
  assert.match(branch, /e\.stopPropagation\(\)/, "and does not fall through to a row or answer handler");
  assert.match(branch, /if \(!qReask\.disabled/, "a button already sending cannot send twice");
});

