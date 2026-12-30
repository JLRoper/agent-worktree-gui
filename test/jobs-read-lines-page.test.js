// THE JOBS READ'S CONSOLE TAIL IS A PAGE (queue row 1639).
//
// The reader's failure: a search in the assistant's box declared "the panel server did not answer within 8s" for a query
// that had 20+ hits. The route behind it waits on the panel's own loop, and the panel's biggest reads were 2,050,368
// bytes for GET /api/jobs (99 cards, of which `lines` was 548,447 - 26.7 percent) and 5,257,178 for GET /api/state.
// `lines` on the jobs read is drawn by NOTHING: public/board/queue-detail.js is the page's only reader of that route and
// it keeps {thread, startedAt, status} for the queue's chip. So the read pages it, the way the queue read pages its
// archive (row 1649): THE OPEN SET ALWAYS ships its whole tail, THE ARCHIVE (every settled card) ships a page, and the
// cut is stated on the card itself (`lineCount`, `linesOmitted`) rather than implied by a shorter array.
//
// This file drives the real route over a recorder, with a real Jobs store and two records that belong to it, so the
// assertion is about the wire the page and the panel's tools read - never about a copy of the projection.
import assert from "node:assert/strict";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { createJobsRoutes } from "../routes/jobs.js";

const AT = "2026-12-30T09:00:00.000Z";
const NOW = "2026-12-30T12:00:00.000Z";

// A console tail of `n` lines, each with its own lid, exactly the shape the store appends (lib/jobs.js recordJobLine).
const consoleLines = (n, prefix = "line") => Array.from({ length: n }, (_, i) => ({ kind: "text", text: `${prefix} ${i}`, lid: i + 1, at: i }));

function storeWith(records) {
  const jobs = new Jobs({ config: {} });
  for (const rec of records) jobs.jobs.set(rec.id, rec);
  return jobs;
}

// THE READ, over the real route. `sendJson` records the status and body the route answered; the store is the real one,
// so `jobs.list({lines})` is the shipped projection and not a stub's idea of it.
function readJobs(jobs, { url = "/api/jobs", method = "GET" } = {}) {
  const routes = createJobsRoutes({
    jobs,
    config: { defaultCwd: "/repo", token: "t" },
    assistant: {},
    broadcast: () => {},
    gonePointers: () => null,
    sendJson: (res, status, body) => {
      res.status = status;
      res.body = body;
    },
    readBody: async () => ({}),
    authorised: () => true,
    treeList: () => ({ rows: [], cached: false }),
  });
  const res = { status: null, body: null };
  return routes({ method, url }, res, "/api/jobs").then((answered) => ({ answered, ...res }));
}

const cardOf = (body, id) => (body.jobs || []).find((j) => j.id === id);

function twoCards() {
  return storeWith([
    { id: "live-1", status: "running", thread: "t-live", startedAt: NOW, lines: consoleLines(60, "live") },
    { id: "done-1", status: "done", thread: "t-done", startedAt: AT, endedAt: AT, lines: consoleLines(60, "done") },
  ]);
}

test("the open set ships its whole tail and the archive ships a page, both stating what they cut", async () => {
  const { answered, status, body } = await readJobs(twoCards());
  assert.equal(answered, true);
  assert.equal(status, 200);

  const live = cardOf(body, "live-1");
  assert.equal(live.lines.length, 60, "a live card ships its whole 60-line tail: those lines are what it is doing now");
  assert.equal(live.linesOmitted, 0, "and says it left nothing behind");
  assert.equal(live.lineCount, 60, "the record's own count travels either way");
  assert.equal(live.lines[59].text, "live 59", "the tail is the END of the console, not the start");

  const done = cardOf(body, "done-1");
  assert.equal(done.lines.length, 8, "a settled card ships the archive page");
  assert.equal(done.lineCount, 60, "and the count of everything the record holds");
  assert.equal(done.linesOmitted, 52, "and how many it left behind - a shorter array never reads as a short record");
  assert.equal(done.lines[7].text, "done 59", "the page is the newest eight lines");

  assert.deepEqual(body.lines, { open: 60, archived: 8, asked: null }, "the body states the page it served");
  assert.equal(body.transport !== undefined, true, "the read still carries its transport probe record");
  assert.equal(body.defaultCwd, "/repo", "and the default cwd the page places a card with");
});

test("a card the panel owes an answer about is open too, whatever its status says", async () => {
  const jobs = storeWith([
    { id: "unresolved-1", status: "unknown", thread: "t-u", startedAt: NOW, lines: consoleLines(40, "u") },
    { id: "restored-1", status: "running", thread: "t-r", startedAt: NOW, lines: consoleLines(40, "r"), awaitingGateway: true },
  ]);
  const { body } = await readJobs(jobs);
  assert.equal(cardOf(body, "unresolved-1").lines.length, 40, "a card nobody can answer for keeps its tail");
  assert.equal(cardOf(body, "restored-1").lines.length, 40, "and so does a card a restart restored and has not settled");
});

test("?lines=<n> raises the archive's page and leaves the open set alone", async () => {
  const { status, body } = await readJobs(twoCards(), { url: "/api/jobs?lines=60" });
  assert.equal(status, 200);
  assert.equal(cardOf(body, "done-1").lines.length, 60, "the caller asked for the whole archive tail and got it");
  assert.equal(cardOf(body, "done-1").linesOmitted, 0);
  assert.equal(cardOf(body, "live-1").lines.length, 60, "the open set is not a parameter");
  assert.deepEqual(body.lines, { open: 60, archived: 60, asked: "60" });
});

test("?lines=0 is the counts alone, and it still says what it dropped", async () => {
  const { body } = await readJobs(twoCards(), { url: "/api/jobs?lines=0" });
  const done = cardOf(body, "done-1");
  assert.equal(done.lines.length, 0, "a caller asking for no console lines gets none");
  assert.equal(done.linesOmitted, 60, "and the card names all 60 it left behind");
  assert.equal(done.lineCount, 60);
  assert.equal(cardOf(body, "live-1").lines.length, 60, "the live card's tail is not a page and cannot be emptied");
});

test("a lines parameter that is not a whole number in range is a 400, never a silent coercion", async () => {
  for (const asked of ["99", "-1", "1.5", "eight", "0x10"]) {
    const { status, body } = await readJobs(twoCards(), { url: `/api/jobs?lines=${encodeURIComponent(asked)}` });
    assert.equal(status, 400, `lines=${asked} is refused`);
    assert.match(String(body.error), /whole number from 0 to 60/, `lines=${asked} says what the range is: ${body.error}`);
  }
});

test("the same store read twice, paged and unpaged, names the same cards and the newest row both times", async () => {
  const jobs = twoCards();
  jobs.jobs.set("newest-1", { id: "newest-1", status: "queued", thread: "t-new", startedAt: "2026-12-30T13:00:00.000Z", lines: consoleLines(3, "new") });
  const plain = await readJobs(jobs, { url: "/api/jobs?lines=60" });
  const paged = await readJobs(jobs, { url: "/api/jobs" });
  const ids = (r) => (r.body.jobs || []).map((j) => j.id);
  assert.deepEqual(ids(paged), ids(plain), "the page is a page, not a smaller queue: the same cards, in the same order");
  assert.equal(ids(paged)[0], "newest-1", "the newest card is first, on both reads");
  for (const id of ["live-1", "done-1", "newest-1"]) {
    assert.equal(Boolean(cardOf(paged.body, id)), true, `${id} is on the paged read`);
    assert.equal(cardOf(paged.body, id).status, cardOf(plain.body, id).status, `${id} carries the same status both times`);
  }
});

test("a listener that is not this route still gets the whole tail: the default summary did not move", () => {
  const jobs = twoCards();
  for (const card of jobs.list()) {
    assert.equal(card.lines.length, 60, `${card.id} keeps its 60-line tail for a job frame, an attach answer or the board`);
    assert.equal(card.linesOmitted, 0);
    assert.equal(card.lineCount, 60, "the count is on every card now, which is what lets the page read a cut as a cut");
  }
});