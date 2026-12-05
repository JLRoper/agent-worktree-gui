// A SETTLED CLARIFY CARD IS STILL ANSWERABLE FROM THE POPUP - as a reply on the thread that asked.
//
// The popup lists the persisted clarify store; the turn's own card is a dead trace once its run ends (public/app.js
// `questionPrompt`, row 94c4f27b). Row 932 gave the popup the answer controls; this pins the half that was missing:
//
//   1. the READ. A question the reader never answered, whose asking turn has settled and whose record still carries
//      it, is answerable LATE (lib/clarify-history.js `resolveCard`) - not a dead leftover. A run the READER stopped
//      is never one: an answer does not restart a stop. The header count stays the runs actually parked.
//   2. the DELIVERY. A late answer whose run the gateway no longer has (a 404 read, or `run_not_found` on the POST)
//      is a run that ENDED, so it takes the reply path instead of a refusal (lib/jobs/control.js `answerQuestion`),
//      and a stop still outranks the word the attempt came back with (lib/clarify-answer.js `answerDelivery`).
//   3. the ROW. The popup draws a late row with the same choices a live card draws, the reason its wait stopped, and
//      the re-ask beside them; a stopped row keeps drawing only its reason and the re-ask.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";
import { CARD_LEFT_ENDED, clarifyCards, clarifyItems, resolveCard, outstandingOf } from "../lib/clarify-history.js";
import { answerDelivery } from "../lib/clarify-answer.js";

await import("../public/core/clarify-choice.js");
await import("../public/core/clarify-cards.js");
await import("../public/core/clarify-history.js");
await import("../public/core/clarify-answer-card.js");

const Core = globalThis.wtClarifyHistory;
const NOW = Date.UTC(2026, 11, 4, 22, 30);
const iso = (ms) => new Date(ms).toISOString();
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** One store row (an ask), in the shape the route sends. */
const asked = (over = {}) => ({
  seq: 40,
  key: "clarify:t1:p1",
  requestId: "p1",
  jobId: "t1",
  thread: "wt-settled-thread",
  agent: "the settled agent",
  tree: "wt-settled",
  question: "Which way should this land?",
  choices: ["the first way", "the second way"],
  multiSelect: false,
  links: [],
  base: "",
  askedAt: iso(NOW - 90 * 60_000),
  deadline: null,
  timeoutSeconds: 300,
  reasks: 0,
  status: "open",
  answer: "",
  answeredBy: "",
  answeredAt: null,
  closedWhy: "",
  closedAt: null,
  ...over,
});

/** The job record the panel holds: a settled turn whose question survived on `questionDone`. */
const settledJob = (over = {}) => ({
  id: "t1",
  thread: "wt-settled-thread",
  status: "done",
  runId: "run-t1",
  endedAt: iso(NOW - 80 * 60_000),
  question: null,
  questionDone: {
    key: "clarify:t1:p1",
    jobId: "t1",
    thread: "wt-settled-thread",
    closed: true,
    why: "the turn ended",
    question: "Which way should this land?",
    choices: ["the first way", "the second way"],
    askedAt: iso(NOW - 90 * 60_000),
    at: iso(NOW - 80 * 60_000),
    context: { thread: "wt-settled-thread", turnId: "t1", askedAt: iso(NOW - 90 * 60_000) },
  },
  ...over,
});
const liveJob = (over = {}) => ({
  id: "t1",
  thread: "wt-settled-thread",
  status: "running",
  runId: "run-t1",
  question: { key: "clarify:t1:p1", requestId: "p1", question: "Which way should this land?", choices: ["the first way", "the second way"] },
  questionDone: null,
  ...over,
});
const jobsOf = (list) => (id) => list.find((j) => String(j.id) === String(id)) || null;
const settled = (j) => !["running", "queued", "starting", "parked"].includes(String(j?.status || ""));

// ---- 1. the read ------------------------------------------------------------------------------------------------
test("a settled card the reader never answered reads answerable LATE, not a dead leftover", () => {
  const item = clarifyItems([asked()])[0];
  const out = resolveCard(item, { jobOf: jobsOf([settledJob()]), settled });
  assert.equal(out.state, "open", "the card is still answerable, so it is not closed");
  assert.equal(out.answerable, true);
  assert.equal(out.late, true, "and it says which kind of open it is");
  assert.equal(out.leftover, false, "a late card is not a leftover");
  assert.equal(out.closedWhy, CARD_LEFT_ENDED, "it keeps the reason its wait stopped");
});

test("a late row keeps the store's own reason when the close wrote one", () => {
  const item = clarifyItems([asked({ status: "closed", closedWhy: "timed out", closedAt: iso(NOW - 85 * 60_000) })])[0];
  const out = resolveCard(item, { jobOf: jobsOf([settledJob()]), settled });
  assert.equal(out.state, "open");
  assert.equal(out.late, true);
  assert.equal(out.closedWhy, "timed out", "the row still says the five minutes ran out");
});

test("a run the reader STOPPED is never answerable late", () => {
  const item = clarifyItems([asked()])[0];
  const stopped = settledJob({ status: "cancelled", stoppedBy: "reader" });
  const out = resolveCard(item, { jobOf: jobsOf([stopped]), settled });
  assert.equal(out.state, "closed", "an answer does not restart a stop");
  assert.equal(out.late, undefined);
  assert.equal(out.cardWhy, CARD_LEFT_ENDED);
});

test("a settled turn whose record names a DIFFERENT question moved past this one", () => {
  const item = clarifyItems([asked()])[0];
  const moved = settledJob({ questionDone: { key: "clarify:t1:p9", closed: true, why: "the turn ended" } });
  const out = resolveCard(item, { jobOf: jobsOf([moved]), settled });
  assert.equal(out.state, "closed", "the panel cannot answer a question its record does not name");
  assert.equal(out.late, undefined);
});

test("a live turn parked on the same card is open and NOT late; a live turn asking something else is a leftover", () => {
  const item = clarifyItems([asked()])[0];
  const live = resolveCard(item, { jobOf: jobsOf([liveJob()]), settled });
  assert.deepEqual([live.state, live.answerable, live.late], ["open", true, false], "the parked card is the live kind of open");
  const elsewhere = resolveCard(item, {
    jobOf: jobsOf([liveJob({ question: { key: "clarify:t1:p7", requestId: "p7", question: "another question" } })]),
    settled,
  });
  assert.equal(elsewhere.state, "closed");
  assert.equal(elsewhere.leftover, true);
});

test("an answered row is an answer, whatever the jobs say", () => {
  const answeredItem = clarifyItems([asked({ status: "answered", answer: "the first way", answeredAt: iso(NOW - 60 * 60_000) })])[0];
  assert.equal(resolveCard(answeredItem, { jobOf: jobsOf([settledJob()]), settled }), answeredItem);
});

test("the header count is the runs parked, never a late card", () => {
  const item = clarifyItems([asked()])[0];
  const late = resolveCard(item, { jobOf: jobsOf([settledJob()]), settled });
  assert.equal(outstandingOf([late]), 0, "nothing is stopped waiting on a late card");
  const live = resolveCard(item, { jobOf: jobsOf([liveJob()]), settled });
  assert.equal(outstandingOf([live]), 1, "a parked run is");
  const cards = clarifyCards([asked()], { jobOf: jobsOf([settledJob()]), settled });
  assert.equal(cards.open.length, 1, "the card is still listed as answerable");
  assert.equal(cards.outstanding, 0);
});

// ---- 2. the delivery --------------------------------------------------------------------------------------------
test("a run the gateway no longer has takes the REPLY path, not a refusal", () => {
  const out = answerDelivery({ job: settledJob(), resumed: { ok: false, undelivered: true, code: "run_ended", runStatus: "gone" } });
  assert.equal(out.mode, "reply", "the run ended; the answer continues the thread that asked");
  assert.match(out.why, /gone|ended/);
});

test("a stop still outranks the word the attempt came back with", () => {
  const out = answerDelivery({ job: settledJob({ status: "cancelled" }), resumed: { ok: false, undelivered: true, runStatus: "gone" } });
  assert.equal(out.mode, "refuse", "'gone' must not turn a reader's stop into a continuation");
  assert.match(out.why, /stopped that run \(cancelled\)/);
});

test("a gateway that refused the answer (not a delivery failure) is still a refusal", () => {
  const out = answerDelivery({ job: settledJob(), resumed: { ok: false, code: "invalid_params", error: "bad body" } });
  assert.equal(out.mode, "refuse");
});

// ---- 3. the row -------------------------------------------------------------------------------------------------
async function rowHarness(state) {
  const source = (await readFile(new URL("../public/clarify-history.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const rowSource = sliceBetween(source, "function chRowShell(", "// Repaint the list");
  const build = new Function(
    "chCore",
    "chAnswer",
    "chEsc",
    "clarifyHist",
    `${rowSource}\nreturn { clarifyHistoryRowHtml, chChoicesHtml, chAnswerNote, chReaskHtml };`,
  );
  return build(() => Core, () => globalThis.wtClarifyAnswerCard, esc, state);
}

test("the popup draws a late row with its choices, its reason and the re-ask", async () => {
  const late = resolveCard(clarifyItems([asked({ status: "closed", closedWhy: "timed out", closedAt: iso(NOW - 85 * 60_000) })])[0], {
    jobOf: jobsOf([settledJob()]),
    settled,
  });
  const state = { entries: [late], active: 0, folds: new Set(), reasking: new Set(), answering: new Set(), refusals: new Map(), localAnswered: new Map() };
  const row = await rowHarness(state);
  const html = row.clarifyHistoryRowHtml(late, 0);
  assert.match(html, /class="ch-row is-late/, "the row is drawn as the late kind of open");
  assert.match(html, /its turn ended - an answer continues it/, "it says what a press will do");
  assert.match(html, /timed out after \d+m/, "and why the wait stopped");
  const values = [...html.matchAll(/data-chvalue="([^"]*)"/g)].map((m) => m[1].replace(/&#39;/g, "'"));
  assert.deepEqual(values, ["the first way", "the second way", "Doesn't matter"], "the same choices a live card draws, no-preference last");
  assert.match(html, /class="ch-reask"/, "the re-ask stays beside the answer");
  assert.doesNotMatch(html, /ch-mark-closed/, "a late row never reads as a missed one");
  assert.doesNotMatch(html, /is-closed/, "nor as a dead trace");
});

test("a stopped row still draws only its reason and the re-ask", async () => {
  const stopped = resolveCard(clarifyItems([asked({ status: "closed", closedWhy: "cancelled", closedAt: iso(NOW - 80 * 60_000) })])[0], {
    jobOf: jobsOf([settledJob({ status: "cancelled" })]),
    settled,
  });
  const state = { entries: [stopped], active: 0, folds: new Set(), reasking: new Set(), answering: new Set(), refusals: new Map(), localAnswered: new Map() };
  const row = await rowHarness(state);
  const html = row.clarifyHistoryRowHtml(stopped, 0);
  assert.match(html, /class="ch-row is-closed/);
  assert.doesNotMatch(html, /data-chvalue/, "no answer control on a card the reader stopped");
  assert.match(html, /class="ch-reask"/);
});
