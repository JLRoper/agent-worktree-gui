// ASK OWNER: who a parked clarify card goes to, what the owner reads, and when the card comes back.
//
// The reader's request, twice: every clarify card carries a permanent `Ask owner` control, and pressing it asks the
// assistant that owns the asking run to make the decision. An assistant's own card goes UP to the director, never
// sideways to the thread parked on it. The panel never default-answers behind the owner, and it returns the card to
// the reader at a stated cap.
//
// WHAT THIS FILE PINS, with no gateway and no clock of its own:
//
//   1. the routing answer: worker to its assistant, an assistant's own card to the director, no director refused;
//   2. the window: 240 s inside a 300 s card, nothing offered on a 90 s one, the cap alone when the gateway waits
//      forever, and the deadline minus the reader's reserve when that is sooner;
//   3. the message: the sentence the reader asked for, the question and every choice VERBATIM, the thread and tree;
//   4. the cap fallback: `asked` returns to the reader at `until`, an answer in flight holds it, a passed gateway
//      deadline says nothing was sent;
//   5. the store: the record is written at the press, a second press sends nothing, and the sweep puts it back;
//   6. the ANSWER line parses, and the vocabulary keeps its other kinds.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { parseActions, actionGrammar } from "../lib/assistant/actions.js";
import {
  OWNER_CAP_MS,
  OWNER_MIN_MS,
  READER_RESERVE_MS,
  ownerAskLine,
  ownerAskMessage,
  ownerAskOpen,
  ownerAskSettle,
  ownerRoute,
  ownerWindow,
} from "../lib/clarify-owner.js";

const clock = (ms) => new Date(Number(ms)).toISOString().slice(11, 16);
const at = (minutes) => Date.UTC(2026, 11, 1, 14, 0, 0) + minutes * 60_000;
const T0 = Date.UTC(2026, 11, 1, 14, 0, 0);

// ---- 1. who the card goes to --------------------------------------------------------------------------
test("a worker's card goes to the assistant that owns the asking run", () => {
  const route = ownerRoute({ ownerId: "assistant-2", ownerName: "Assistant #2" });
  assert.equal(route.offered, true);
  assert.equal(route.ownerId, "assistant-2");
  assert.equal(route.ownerName, "Assistant #2");
  assert.equal(route.kind, "assistant");
  assert.match(route.why, /owns the asking run/);
});

test("an assistant's own card goes UP to the director, never sideways to its own thread", () => {
  const route = ownerRoute({ own: true, ownerId: "assistant-2", ownerName: "Assistant #2", directorId: "assistant-director", directorName: "Assistant Director" });
  assert.equal(route.offered, true);
  assert.equal(route.ownerId, "assistant-director", "the director, not the asker");
  assert.equal(route.kind, "director");
  assert.match(route.why, /goes up to the director/);
});

test("a board with no director refuses the up hand-off by name, and never falls back to the asker", () => {
  const route = ownerRoute({ own: true, ownerId: "assistant-2", ownerName: "Assistant #2" });
  assert.equal(route.offered, false);
  assert.equal(route.ownerId, null, "no sideways wake is invented");
  assert.match(route.why, /no director/);
});

test("a card no assistant owns is not offered an owner", () => {
  const route = ownerRoute({});
  assert.equal(route.offered, false);
  assert.match(route.why, /nobody to ask/);
});

// ---- 2. the window ------------------------------------------------------------------------------------
test("a 300 s card gives the owner 240 s and keeps the reader a minute", () => {
  const win = ownerWindow({ now: T0, deadline: T0 + 300_000 });
  assert.equal(win.offered, true);
  assert.equal(win.until, T0 + 300_000 - READER_RESERVE_MS);
  assert.equal(win.leftMs, 240_000);
  assert.equal(OWNER_CAP_MS + READER_RESERVE_MS, 360_000, "the cap plus the reserve is bigger than one card, which is why the cap is a sub-window");
});

test("a 90 s card is not offered: 30 s is below the floor, and the reason says how little is left", () => {
  const win = ownerWindow({ now: T0, deadline: T0 + 90_000 });
  assert.equal(win.offered, false);
  assert.equal(win.leftMs, 30_000);
  assert.ok(win.leftMs < OWNER_MIN_MS);
  assert.match(win.why, /only 30s/);
});

test("the cap is the only bound when the gateway waits forever", () => {
  const win = ownerWindow({ now: T0, deadline: null });
  assert.equal(win.offered, true);
  assert.equal(win.until, T0 + OWNER_CAP_MS);
});

test("a window already gone offers nothing", () => {
  const win = ownerWindow({ now: T0, deadline: T0 - 1000 });
  assert.equal(win.offered, false);
  assert.match(win.why, /already run out/);
});

test("the record a card is raised with is `ready`, so the control is permanent from the first paint", () => {
  const record = ownerAskOpen({ route: ownerRoute({ ownerId: "assistant-2", ownerName: "Assistant #2" }), window: ownerWindow({ now: T0, deadline: T0 + 300_000 }) });
  assert.equal(record.state, "ready");
  assert.equal(record.offered, true);
  assert.equal(record.assistantId, "assistant-2");
  assert.equal(record.until, null, "nothing is timed until the reader presses it");
  assert.equal(ownerAskLine(record), "", "a ready card needs no sentence under the button");
});

test("an offered route with no time left is drawn disabled, and the reason is the window's", () => {
  const record = ownerAskOpen({ route: ownerRoute({ ownerId: "assistant-2", ownerName: "Assistant #2" }), window: ownerWindow({ now: T0, deadline: T0 + 60_000 }) });
  assert.equal(record.state, "ready");
  assert.equal(record.offered, false);
  assert.match(record.why, /only 0s|already run out|too little/);
});

// ---- 3. the message -----------------------------------------------------------------------------------
const MESSAGE = ownerAskMessage({
  jobId: "job-1",
  question: "Which summary do you want?",
  choices: ["Finish: land it (Recommended)", "Deeper: extend it", "Route: move it", "Ask: park it"],
  thread: "wtgui-clarify-ask-owner-1",
  tree: "clarifyAskOwner-8a66c2",
  branch: "wtgui/clarifyAskOwner-8a66c2",
  ownerName: "Assistant #2",
  until: T0 + 240_000,
  clock: () => "14:05",
});

test("the message says the user asked THEM to make the decision", () => {
  assert.match(MESSAGE, /^The user asked you to make this decision\./);
});

test("the message carries the question and every choice verbatim, in the card's order", () => {
  assert.ok(MESSAGE.includes('"Which summary do you want?"'), "the question is quoted, not summarised");
  for (const label of ["Finish: land it (Recommended)", "Deeper: extend it", "Route: move it", "Ask: park it"]) {
    assert.ok(MESSAGE.includes(label), `the choice is verbatim: ${label}`);
  }
  const order = ["Finish: land it (Recommended)", "Deeper: extend it", "Route: move it", "Ask: park it"].map((c) => MESSAGE.indexOf(c));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "the card's own order is kept");
});

test("the message names the asking thread, the tree and the card", () => {
  assert.match(MESSAGE, /Asking thread: wtgui-clarify-ask-owner-1/);
  assert.match(MESSAGE, /Tree: clarifyAskOwner-8a66c2 \(branch wtgui\/clarifyAskOwner-8a66c2\)/);
  assert.match(MESSAGE, /Card: job-1/);
});

test("the message states the cap, the fallback, and the exact ANSWER line", () => {
  assert.match(MESSAGE, /Answer it before 14:05\./);
  assert.match(MESSAGE, /the card goes back to the reader and nothing is decided for them/);
  assert.match(MESSAGE, /ANSWER job-1 \| <one offered label as written, or your own words>/);
});

test("no string in the owner module carries an em or en dash", async () => {
  const source = await readFile(new URL("../lib/clarify-owner.js", import.meta.url), "utf8");
  assert.equal(/[\u2013\u2014]/.test(source), false, "the message rides in a prompt other agents read back");
});

// ---- 4. the cap fallback ------------------------------------------------------------------------------
const ASKED = { state: "asked", name: "Assistant #2", assistantId: "assistant-2", at: new Date(T0).toISOString(), until: T0 + 240_000 };

test("a card with an owner stays with it until the cap", () => {
  const v = ownerAskSettle({ ownerAsk: ASKED, now: T0 + 60_000, clock });
  assert.equal(v.state, "asked");
  assert.equal(v.changed, false);
  assert.match(ownerAskLine(ASKED, { clock }), /Assistant #2 is deciding - back to you at 14:04/);
});

test("at the cap the card returns to the reader, with the sentence and the reason", () => {
  const v = ownerAskSettle({ ownerAsk: ASKED, now: T0 + 240_000, clock });
  assert.equal(v.state, "returned");
  assert.equal(v.changed, true);
  assert.equal(v.line, "no answer from Assistant #2 - the card is yours again");
  assert.match(v.why, /no answer from Assistant #2 before 14:04/);
});

test("an answer in flight holds the cap: the reader's press owns the card", () => {
  const v = ownerAskSettle({ ownerAsk: ASKED, now: T0 + 300_000, answerInFlight: true, clock });
  assert.equal(v.state, "asked");
  assert.equal(v.changed, false);
  assert.match(v.why, /in flight/);
});

test("the gateway's deadline passing first says nothing was sent, instead of claiming a timeout", () => {
  const v = ownerAskSettle({ ownerAsk: ASKED, now: T0 + 300_000, deadline: T0 + 300_000, clock });
  assert.equal(v.state, "returned");
  assert.equal(v.changed, true);
  assert.match(v.line, /the gateway's window ran out while Assistant #2 was deciding - nothing was sent/);
});

test("a card that is not with an owner is left alone by the sweep", () => {
  for (const state of ["ready", "returned", "answered"]) {
    const v = ownerAskSettle({ ownerAsk: { ...ASKED, state }, now: T0 + 999_999, clock });
    assert.equal(v.state, state);
    assert.equal(v.changed, false);
  }
  assert.deepEqual(ownerAskSettle({ ownerAsk: null }), { state: "", changed: false, why: "", line: "" });
});

// ---- 5. the store writes the record, and the sweep writes the return ------------------------------------
async function store(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-clarify-owner-"));
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir, "jobs.json"), apiServer: { url: "http://gateway.test", key: "k" }, defaultCwd: dir },
    onEvent: () => {},
    onLog: () => {},
  });
  for (const timer of [jobs.titleSweep, jobs.approvalSweep, jobs.approvalReconcile, jobs.ownerSweep]) clearInterval(timer);
  jobs.persistTimer && clearTimeout(jobs.persistTimer);
  t.after(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return { jobs, dir };
}

const card = (over = {}) => ({
  id: "job-1",
  thread: "wtgui-clarify-ask-owner-1",
  runId: "run-1",
  status: "running",
  prompt: "ask once",
  branch: "wtgui/clarifyAskOwner-8a66c2",
  worktree: "clarifyAskOwner-8a66c2",
  startedAt: new Date(T0 - 60_000).toISOString(),
  lines: [],
  question: {
    key: "clarify:job-1:p-1",
    requestId: "p-1",
    question: "Which summary do you want?",
    choices: ["Finish: land it (Recommended)", "Deeper: extend it", "Route: move it", "Ask: park it"],
    at: new Date(T0 - 60_000).toISOString(),
    deadline: T0 + 300_000,
    reasks: 0,
    lastAskedAt: null,
    ownerAsk: ownerAskOpen({
      route: ownerRoute({ ownerId: "assistant-2", ownerName: "Assistant #2" }),
      window: ownerWindow({ now: T0 - 60_000, deadline: T0 + 300_000 }),
    }),
  },
  questionDone: null,
  ...over,
});

test("the press writes the record, names the owner in it, and a second press sends nothing new", async (t) => {
  const { jobs } = await store(t);
  jobs.clarifyOwnerFor = () => ownerRoute({ ownerId: "assistant-2", ownerName: "Assistant #2" });
  jobs.jobs.set("job-1", card());

  const first = jobs.askOwner("job-1", { requestId: "p-1", at: T0 });
  assert.equal(first.ok, true);
  assert.equal(first.ownerAsk.state, "asked");
  assert.equal(first.ownerAsk.assistantId, "assistant-2");
  assert.equal(first.ownerAsk.until, T0 + 240_000, "the cap is inside the gateway's window, with the reader's minute kept");
  assert.match(first.ownerAsk.why, /the reader asked Assistant #2 to decide/);
  assert.match(first.message, /The user asked you to make this decision\./);

  const second = jobs.askOwner("job-1", { requestId: "p-1", at: T0 + 1000 });
  assert.equal(second.ok, true);
  assert.equal(second.already, true, "one card, one hand-off");
  assert.equal(second.message, undefined, "and no second message to wake anyone with");
  assert.equal(jobs.jobs.get("job-1").question.ownerAsk.until, T0 + 240_000, "the first cap is the one that stands");
});

test("the press is refused by name when there is no owner, no time, or a different question", async (t) => {
  const { jobs } = await store(t);
  jobs.clarifyOwnerFor = () => ownerRoute({});
  jobs.jobs.set("job-1", card());
  const noOwner = jobs.askOwner("job-1", { requestId: "p-1", at: T0 });
  assert.equal(noOwner.ok, false);
  assert.equal(noOwner.code, "no_owner");
  assert.match(noOwner.error, /nobody to ask/);

  jobs.clarifyOwnerFor = () => ownerRoute({ ownerId: "assistant-2", ownerName: "Assistant #2" });
  jobs.jobs.get("job-1").question.deadline = T0 + 90_000;
  const short = jobs.askOwner("job-1", { requestId: "p-1", at: T0 });
  assert.equal(short.ok, false);
  assert.equal(short.code, "window_too_short");

  jobs.jobs.get("job-1").question.deadline = T0 + 300_000;
  const other = jobs.askOwner("job-1", { requestId: "p-other", at: T0 });
  assert.equal(other.ok, false);
  assert.equal(other.code, "question_gone");
});

test("the sweep puts the card back at the cap, and the record says no answer came", async (t) => {
  const { jobs } = await store(t);
  jobs.clarifyOwnerFor = () => ownerRoute({ ownerId: "assistant-2", ownerName: "Assistant #2" });
  jobs.jobs.set("job-1", card());
  jobs.askOwner("job-1", { requestId: "p-1", at: T0 });

  assert.equal(jobs.sweepOwnerAsks(T0 + 60_000), 0, "before the cap, nothing moves");
  assert.equal(jobs.sweepOwnerAsks(T0 + 240_000), 1, "at the cap, one card comes back");
  const q = jobs.jobs.get("job-1").question;
  assert.equal(q.ownerAsk.state, "returned");
  assert.match(q.ownerAsk.line, /no answer from Assistant #2 - the card is yours again/);
  assert.equal(jobs.sweepOwnerAsks(T0 + 300_000), 0, "and it comes back once");
  assert.equal(q.reasks, 0, "the card is the reader's again without being re-asked");
});

test("taking the card back is a return, not an answer", async (t) => {
  const { jobs } = await store(t);
  jobs.clarifyOwnerFor = () => ownerRoute({ ownerId: "assistant-2", ownerName: "Assistant #2" });
  jobs.jobs.set("job-1", card());
  jobs.askOwner("job-1", { requestId: "p-1", at: T0 });

  const back = jobs.returnOwnerAsk("job-1", { by: "reader", at: T0 + 30_000 });
  assert.equal(back.ok, true);
  assert.equal(back.ownerAsk.state, "returned");
  assert.equal(jobs.jobs.get("job-1").questionDone, null, "the question is still open: taking it back is not an answer");
  assert.equal(jobs.jobs.get("job-1").question.ownerAsk.state, "returned");
});

// ---- 6. the owner's line, and the vocabulary -----------------------------------------------------------
test("the owner's ANSWER line parses, and the four other kinds are untouched", () => {
  const out = parseActions(
    [
      "ANSWER job-1 | Finish: land it (Recommended)",
      "ANSWER job-2 | I would do the deeper fix, because the seam is where it broke.",
      "TO wtgui-worker-1: carry on",
      "QUEUE assistant-2 | pick up the report",
      "MESSAGE assistant-director | the row is parked",
      "SPAWN #12 agent-worktree-gui | land it",
    ].join("\n"),
  );
  assert.deepEqual(out.answer, [
    { card: "job-1", text: "Finish: land it (Recommended)" },
    { card: "job-2", text: "I would do the deeper fix, because the seam is where it broke." },
  ]);
  assert.equal(out.to.length, 1);
  assert.equal(out.queue.length, 1);
  assert.equal(out.message.length, 1);
  assert.equal(out.spawn.length, 1);
  assert.equal(out.answer.length, 2);
});

test("the grammar offers ANSWER to every assistant, not only the director", () => {
  const common = actionGrammar({}).join("\n");
  assert.match(common, /ANSWER <card id> \| <one offered label as written, or your own words>/);
  const director = actionGrammar({}, { director: true }).join("\n");
  assert.match(director, /ANSWER <card id>/, "the director can be an owner too");
});

test("the settled sentence for an answered card names who decided", () => {
  const done = { ...ASKED, state: "answered", decidedBy: "assistant-2" };
  assert.equal(ownerAskLine(done), "answered by Assistant #2 at your request");
});
