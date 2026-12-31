// THE CHIP COUNTS WHAT CAN BE ANSWERED (queue row 1741).
//
// The reader's n8n-workflow card advertised "2 waiting on you" while both questions were asked by runs that had
// ENDED and landed: nobody could answer either one, and no count had noticed. The row named three fixes, and this is
// the arithmetic behind all three:
//
//   STATE               COUNTED?   WHY
//   parked, inside cap  yes        a run is stopped here until the reader decides
//   queued behind one   no         it is not on the card yet (pending)
//   run ended, in cap   no         answerable late, but nothing is stopped on it
//   cap passed          no         expired: the window the card stated has closed
//
//   1. the project header's chip (`clarifyWaitingFor`, public/board-scaffold.js) counts the WAITING cards of one
//      project, and only those - a card that says `waiting: false` is never counted however it arrived;
//   2. the route puts the waiting cards in `open` and the ended-run ones in `late`, so the array the chip counts is
//      the array the popup draws (routes/clarify-history.js);
//   3. the store keeps the cap: `expiresAt` is written at the ask, `expiredAt` is written by the close that saw it
//      pass, and `reconcile` closes such a row as "expired" at the cap's own moment rather than at the moment it
//      happened to look;
//   4. the popup's project press draws exactly the counted array (`chScopeSync`, public/clarify-history.js).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { sliceBetween } from "../tools/panel-testkit.mjs";
import { ClarifyHistory, capOf, expiredAtFor } from "../lib/clarify-history.js";
import { createClarifyHistoryRoutes } from "../routes/clarify-history.js";

const iso = (ms) => new Date(ms).toISOString();
const NOW = Date.UTC(2026, 11, 31, 5, 10);
const ASKED_MS = NOW - 20 * 60_000; // asked twenty minutes ago
const CAP_MS = ASKED_MS + 5 * 60_000; // with the five minute window a card states
const LIVE_MS = NOW - 2 * 60_000; // a card asked two minutes ago: inside its cap

const card = (over = {}) => ({
  seq: 1,
  key: "clarify:aa5b1a9e:0d8b853327",
  requestId: "0d8b853327",
  jobId: "aa5b1a9e",
  thread: "wtgui-a-thread",
  agent: "an agent",
  tree: "n8n-workflow",
  project: "n8n-workflow",
  question: "which next direction?",
  choices: ["one", "two"],
  askedAt: iso(ASKED_MS),
  deadline: CAP_MS,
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

// ---- 1. the chip ------------------------------------------------------------------------------------------------
const scaffold = readFileSync(new URL("../public/board-scaffold.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");

function clarifyWaitingFor(hist) {
  const source = sliceBetween(scaffold, "function clarifyWaitingFor(", "\n// The one chip that says a human is needed here", "public/board-scaffold.js");
  const build = new Function("clarifyHist", `${source}\nreturn clarifyWaitingFor;`);
  return build(hist);
}

test("the chip counts the waiting cards of one project, and nothing that is not waiting", () => {
  const waiting = clarifyWaitingFor({
    cards: {
      open: [
        { project: "n8n-workflow", waiting: true, requestId: "p1" },
        { project: "n8n-workflow", waiting: true, requestId: "p2" },
        { project: "agent-worktree-gui", waiting: true, requestId: "p3" },
      ],
      // The ended-run cards the hot board actually held: they are in their own list and are never counted.
      late: [{ project: "n8n-workflow", requestId: "p9" }],
    },
  });
  assert.equal(waiting("n8n-workflow"), 2, "two parked carries are two");
  assert.equal(waiting("agent-worktree-gui"), 1);
  assert.equal(waiting("some-other-project"), 0);
});

test("a card that says it is not waiting is never counted, however it arrived", () => {
  const waiting = clarifyWaitingFor({
    cards: { open: [{ project: "n8n-workflow", waiting: false, requestId: "p1" }, { project: "n8n-workflow", requestId: "p2" }] },
  });
  assert.equal(waiting("n8n-workflow"), 1, "the one without the field counts; the one that says false does not");
  assert.equal(clarifyWaitingFor({ cards: {} })("n8n-workflow"), 0, "a payload with no cards counts nothing");
  assert.equal(clarifyWaitingFor(null)("n8n-workflow"), 0, "and neither does an absent one");
});

// ---- 2. the route: open is the counted array, late rides beside it -----------------------------------------------
test("the route's cards read splits the waiting cards from the ones a run left behind", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-waiting-"));
  try {
    const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json"), now: () => NOW });
    // The two cards the reader measured (asked twenty-plus minutes ago, five minute windows), a card a run left behind
    // one minute ago (inside its window), and one whose run is still parked on it.
    const rows = [
      ["clarify:aa5b1a9e:0d8b853327", "aa5b1a9e", "0d8b853327", ASKED_MS, CAP_MS],
      ["clarify:958eba31:3c250c9fb4", "958eba31", "3c250c9fb4", ASKED_MS, CAP_MS],
      ["clarify:late0001:bbbb222222", "late0001", "bbbb222222", NOW - 3 * 60_000, NOW + 2 * 60_000],
      ["clarify:live0001:aaaa111111", "live0001", "aaaa111111", NOW - 60_000, NOW + 240_000],
    ];
    for (const [key, jobId, requestId, askedAt, deadline] of rows) {
      store.ask({
        key,
        jobId,
        requestId,
        thread: `thread-${jobId}`,
        agent: "an agent",
        tree: "n8n-workflow",
        project: "n8n-workflow",
        question: `question from ${jobId}`,
        choices: ["one", "two"],
        askedAt: iso(askedAt),
        deadline,
        timeoutSeconds: 300,
      });
    }
    const ended = (id, key) => ({ id, status: "done", question: null, questionDone: { key, closed: true, why: "the turn ended" } });
    const live = { id: "live0001", status: "running", question: { key: "clarify:live0001:aaaa111111", requestId: "aaaa111111" } };
    const allJobs = [
      ended("aa5b1a9e", "clarify:aa5b1a9e:0d8b853327"),
      ended("958eba31", "clarify:958eba31:3c250c9fb4"),
      ended("late0001", "clarify:late0001:bbbb222222"),
      live,
    ];
    const jobs = { clarifyHistory: store, list: () => allJobs, get: (id) => allJobs.find((j) => j.id === id) || null };
    const sent = [];
    const route = createClarifyHistoryRoutes({ jobs, sendJson: (_res, code, body) => sent.push({ code, body }) });
    const url = new URL("http://127.0.0.1/api/clarify/history?cards=1");
    await route({ method: "GET", url: url.pathname + url.search }, {}, "/api/clarify/history", url);
    const body = sent.pop().body;
    assert.deepEqual(body.open.map((c) => c.jobId), ["live0001"], "only the card a run is parked on is waiting");
    assert.equal(body.outstanding, body.open.length, "the header count IS the size of the counted list");
    assert.equal(body.open[0].waiting, true, "every waiting card says it is waiting");

    // THE TWO THE READER MEASURED ARE IN NEITHER LIST: their five minute windows closed before anyone read them.
    const measured = ["0d8b853327", "3c250c9fb4"];
    for (const id of measured) {
      assert.ok(!body.open.some((c) => c.requestId === id), `${id} is not counted as waiting`);
      assert.ok(!body.late.some((c) => c.requestId === id), `${id} is not answerable late either`);
    }
    const page = new URL("http://127.0.0.1/api/clarify/history");
    await route({ method: "GET", url: page.pathname }, {}, "/api/clarify/history", page);
    const full = sent.pop().body;
    for (const id of measured) {
      const item = full.items.find((i) => i.requestId === id);
      assert.equal(item.state, "closed", `${id} reads closed, never unanswered`);
      assert.equal(item.closedWhy, "expired", `${id} says its cap passed`);
    }
    // The page read's  is every item still open (the popup lists them), so the late card is in it; the WAITING
    // filter is what the count reads, and that is one card.
    assert.deepEqual(full.open.filter((c) => c.waiting !== false).map((c) => c.jobId), ["live0001"]);
    assert.ok(full.late.some((c) => c.jobId === "late0001"), "the paged read carries the late list");
    assert.equal(full.outstanding, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 3. the store keeps the cap ---------------------------------------------------------------------------------
test("the cap is written at the ask, and it is the deadline the card stated", () => {
  const entry = card({ seq: 2 });
  assert.equal(capOf(entry), CAP_MS);
  assert.equal(expiredAtFor(entry, { at: NOW }), CAP_MS, "twenty minutes after a five minute ask, the window has closed");
  const inside = card({ askedAt: iso(NOW - 60_000), deadline: NOW + 240_000 });
  assert.equal(expiredAtFor(inside, { at: NOW }), null, "and a card still inside its window is not expired");
  assert.equal(capOf({ askedAt: iso(ASKED_MS), timeoutSeconds: 300 }), CAP_MS, "a row that kept only the seconds answers the same moment");
  assert.equal(capOf({ askedAt: iso(ASKED_MS) }), null, "a row with no window has no cap, and nothing is invented");
});

test("the store stamps expiresAt at the ask and expiredAt only when the close notices", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-cap-"));
  try {
    const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json"), now: () => NOW });
    const asked = store.ask({ key: "clarify:j:r1", jobId: "j", requestId: "r1", question: "q", askedAt: iso(ASKED_MS), deadline: CAP_MS, timeoutSeconds: 300 });
    assert.equal(asked.expiresAt, CAP_MS, "the record carries the window's own end");
    assert.equal(asked.expiredAt, null, "and no passing yet");
    assert.equal(store.find("clarify:j:r1").status, "open");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reconcile closes a card at its cap, reading expired with the moment the window closed", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-cap-"));
  try {
    const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json"), now: () => NOW });
    store.ask({ key: "clarify:j:r1", jobId: "j", requestId: "r1", question: "q", project: "n8n-workflow", askedAt: iso(ASKED_MS), deadline: CAP_MS, timeoutSeconds: 300 });
    // The run is STILL LIVE and parked on it: the cap outranks the turn, which is what "expired while its run lives" means.
    const parked = { id: "j", status: "running", question: { key: "clarify:j:r1", requestId: "r1" } };
    assert.equal(store.reconcile([parked]), 1, "the sweep closed exactly one row");
    const row = store.find("clarify:j:r1");
    assert.equal(row.status, "closed");
    assert.equal(row.closedWhy, "expired");
    assert.equal(row.expiredAt, iso(CAP_MS), "stamped with the deadline it missed, not with this sweep's clock");
    assert.equal(row.closedAt, iso(CAP_MS));
    assert.equal(store.reconcile([parked]), 0, "and a second pass finds nothing left to do");

    const cards = store.cards({ jobOf: () => parked, settled: () => false, at: NOW });
    assert.equal(cards.open.length, 0, "an expired card is not in the array the chip counts");
    assert.equal(cards.outstanding, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a closed row stays closed through the head read, even while its run is still parked on it", async () => {
  // THE TWO READS MUST AGREE. `?cards=1` collapses only the groups that hold an OPEN entry, so a closed row never
  // reaches its resolver; `?cards=1&head=N` derives over the WHOLE store, and that pass used to read the still-live
  // parked run as "waiting on the reader" and put an expired card back in the list the chip counts. Measured on a
  // real panel: the chip read 1 for a project whose only card had expired ten minutes earlier, and the popup drew it
  // "unanswered". A closed row is closed however live its run is.
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-cap-"));
  try {
    const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json"), now: () => NOW });
    store.ask({ key: "clarify:j:r1", jobId: "j", requestId: "r1", question: "q", project: "n8n-workflow", askedAt: iso(ASKED_MS), deadline: CAP_MS, timeoutSeconds: 300 });
    const parked = { id: "j", status: "running", question: { key: "clarify:j:r1", requestId: "r1" } };
    assert.equal(store.reconcile([parked]), 1, "the cap closed it while the run lives");
    const view = store.view({ count: 50, jobOf: () => parked, settled: () => false, at: NOW });
    assert.equal(view.cardsOpen.length, 0, "the chip's array holds no expired card");
    assert.equal(view.open.length, 0, "and neither does the page read's open list");
    assert.equal(view.late.length, 0, "it is not a late card either: the store closed it");
    const head = (view.head || []).find((r) => r.key === "clarify:j:r1");
    assert.equal(head.state, "closed", "the head draws it closed");
    assert.equal(head.closedWhy, "expired");
    assert.notEqual(head.waiting, true, "nothing about it is waiting");
    assert.ok(!head.answerable, "an expired question is not offered again");
    const row = (store.items({ jobOf: () => parked, settled: () => false, at: NOW }).items || []).find((r) => r.key === "clarify:j:r1");
    assert.equal(row.state, "closed", "and the page read says the same word");
    assert.equal(row.closedWhy, "expired");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a card inside its cap whose run is parked is still counted, and stays answerable", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-cap-"));
  try {
    const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json"), now: () => NOW });
    store.ask({ key: "clarify:j:r1", jobId: "j", requestId: "r1", question: "q", project: "n8n-workflow", askedAt: iso(LIVE_MS), deadline: LIVE_MS + 300_000, timeoutSeconds: 300 });
    const parked = { id: "j", status: "running", question: { key: "clarify:j:r1", requestId: "r1" } };
    assert.equal(store.reconcile([parked]), 0, "a live card inside its window is not touched");
    const cards = store.cards({ jobOf: () => parked, settled: () => false, at: NOW });
    assert.equal(cards.open.length, 1);
    assert.equal(cards.open[0].waiting, true);
    assert.equal(cards.open[0].answerable, true, "the reader can press it");
    assert.equal(cards.outstanding, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 4. the popup's project press draws the counted array --------------------------------------------------------
test("the popup's project press draws the very array the chip counted", async () => {
  const page = readFileSync(new URL("../public/clarify-history.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const source = sliceBetween(page, "function clarifyScopeRowsFor(", "// ---- keyboard", "public/clarify-history.js");
  const hist = {
    scope: "",
    scopeRows: [],
    scopeLate: 0,
    open: true,
    cards: {
      open: [
        { project: "n8n-workflow", requestId: "p1", seq: 1 },
        { project: "n8n-workflow", requestId: "p2", seq: 2 },
        { project: "other", requestId: "p3", seq: 3 },
      ],
      late: [{ project: "n8n-workflow", requestId: "p9", seq: 9 }],
    },
  };
  const paints = [];
  const build = new Function(
    "clarifyHist",
    "clarifyCardList",
    "paintClarifyHistory",
    "clarifyHistoryOpen",
    "clarifyHistoryOpenSearch",
    "clarifyHistoryRefreshCount",
    `${source}\nreturn { clarifyScopeRowsFor, clarifyScopeLateFor, chScopeSync, clarifyHistoryOpenProject };`,
  );
  const api = build(
    hist,
    (v) => (Array.isArray(v) ? v : []),
    () => paints.push("paint"),
    () => paints.push("open"),
    () => paints.push("search"),
    () => paints.push("count"),
  );
  assert.deepEqual(api.clarifyScopeRowsFor("n8n-workflow").map((c) => c.requestId), ["p1", "p2"], "the chip's two cards");
  assert.equal(api.clarifyScopeLateFor("n8n-workflow"), 1, "and one more the project is no longer waiting on");

  hist.scope = "n8n-workflow";
  api.chScopeSync();
  assert.deepEqual(hist.scopeRows.map((c) => c.requestId), ["p1", "p2"], "the open list is the counted array, filtered to the project");

  // The count moved (the reader answered one): the list follows it, on the same array.
  hist.cards = { open: [{ project: "n8n-workflow", requestId: "p2", seq: 2 }], late: hist.cards.late };
  api.chScopeSync();
  assert.deepEqual(hist.scopeRows.map((c) => c.requestId), ["p2"], "a card that stopped waiting leaves the list");

  hist.scope = "";
  api.chScopeSync();
  assert.equal(paints.length, 2, "no scope, no repaint: the popup is not rebuilt for nothing");
});
