// The approvals dock, the three defects the reader reported with a screenshot of it (row #914):
//
//   1. the SAME request was drawn twice - the dock draws a card per RECORD, and two feeds (the panel's own
//      permission cards and the approval transport) can name one request under different record ids;
//   2. pressing Allow once did nothing - the card stayed until its own timer ran out;
//   3. an ask whose asker was gone still offered Allow once / Deny, a handshake nothing could complete.
//
// The tests below are the contract for each, one per defect plus the store-side rule that makes the screenshot's
// duplicate impossible at the source: a panel question posted twice is one ask and one request id.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import { Approvals } from "../lib/approvals.js";
import { RemoteWrites } from "../lib/remote-writes.js";

// public/board/approvals.js is a classic script with no export statement: the page's load order is its module
// system. The slice is evaluated in a context with exactly the names its dock functions read, then the functions
// this test exercises are handed out through one object. `extra` supplies a global the page would have supplied -
// `wtCommandSummary` (core/command-summary.js) is the one a card's derived step summary is read from.
function loadDock(extra = {}) {
  const source = readFileSync(new URL("../public/board/approvals.js", import.meta.url), "utf8");
  const escape = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const context = vm.createContext({
    console,
    esc: escape,
    fmtLeft: (ms) => `${Math.max(1, Math.round(Number(ms) / 1000))}s`,
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    CSS: { escape: (value) => String(value) },
    localStorage: { getItem: () => null, setItem: () => {} },
    document: { querySelector: () => null, querySelectorAll: () => [] },
    ...extra,
  });
  vm.runInContext(
    `${source}\n;globalThis.__dock = { dockAsks, dockRequestId, askIsOrphaned, orphanedAskHtml, approvalCard, remoteWriteBoxHtml, remoteWriteDecidedHtml, retireAnsweredAsk };`,
    context,
    { filename: "approvals.js" },
  );
  return context.__dock;
}

const dock = loadDock();
// The page's own command-summary module, reduced to the one thing a card is being tested for: whether it was asked
// to draw a step summary at all. On a real page the block is `what this will do` + `harmless step: before`.
const SUMMARY_MARK = '<div data-ta-summary="derived">what this will do</div>';
const dockWithSummary = loadDock({ wtCommandSummary: { html: () => SUMMARY_MARK } });

// A store with a clock the test spends by hand: an orphan is the passage of time, and no test here sleeps.
function stores(t, start = "2026-12-03T21:00:00.000Z") {
  let now = Date.parse(start);
  const clock = () => now;
  const spend = (ms) => {
    now += ms;
  };
  const home = mkdtempSync(path.join(os.tmpdir(), "wag-approvals-shape-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const events = [];
  const approvals = new Approvals({ home, now: clock, onEvent: (evt) => events.push(evt) });
  const remoteWrites = new RemoteWrites({
    getPolicy: () => "local-only",
    now: clock,
    onEvent: (evt) => events.push(evt),
    onLog: () => {},
  });
  return { approvals, remoteWrites, events, spend, clock };
}

// ---- 1. two feeds, one request, one card ---------------------------------------------------------------

test("one request named by both feeds under different record ids draws one card", () => {
  // The panel's card: its record id IS the request id.
  const write = {
    id: "rw_ask_77",
    requestId: "rw_ask_77",
    kind: "wave",
    title: 'Delete wave "W6"',
    command: 'delete wave "W6"',
    allowed: ["once", "deny"],
    deadline: 0,
    timeoutSeconds: 300,
    grants: false,
    asker: "panel",
    at: "2026-12-03T21:01:00.000Z",
  };
  // The same request on the other feed: a run's mirrored copy, whose RECORD id is its history key and whose
  // request id is the one the answer route addresses. Keying the dock on the record id drew it twice.
  const mirrored = {
    id: "run:run_9:2026-12-03T21:00:58.000Z",
    requestId: "rw_ask_77",
    command: 'delete wave "W6"',
    allowed: ["once", "deny"],
    deadline: 0,
    receivedAt: "2026-12-03T21:01:00.000Z",
    surface: "gateway run",
  };

  const asks = dock.dockAsks({ writes: [write], approvals: [mirrored] });
  assert.equal(asks.length, 1, "one request, one entry in the dock");
  assert.equal(asks[0].id, "rw_ask_77", "the merge key is the id the answer route addresses");
  assert.equal(asks[0].feed, "write", "the panel's own card leads, as the dock always drew it");

  const html = asks.map((a) => (a.feed === "write" ? dock.remoteWriteBoxHtml(a.record) : dock.approvalCard(a.record))).join("");
  assert.equal((html.match(/data-ask-id="rw_ask_77"/g) || []).length, 1, "the drawn dock holds one card for it");
});

test("two different requests, and a record with no id at all, are still drawn", () => {
  const asks = dock.dockAsks({
    writes: [{ id: "rw_1", requestId: "rw_1", command: "a" }],
    approvals: [
      { id: "ap_2", requestId: "ap_2", command: "b" },
      // No id anywhere: it cannot be merged with anything, and dropping it would hide a question.
      { command: "c" },
    ],
  });
  assert.deepEqual(
    [...asks].map((a) => a.id),
    ["rw_1", "ap_2", ""],
  );
});

test("a panel question posted twice is one ask and one request id", (t) => {
  const { remoteWrites } = stores(t);
  const ask = () =>
    remoteWrites.request({
      kind: "wave",
      title: 'Delete wave "W6"',
      command: 'delete wave "W6"',
      allowed: ["once", "deny"],
      grants: false,
      dedupeKey: "wave-remove:init_1:delete wave \"W6\"",
      resume: async () => ({ ok: true }),
    });

  const first = ask();
  const second = ask();
  assert.equal(second.id, first.id, "the retry reuses the pending request instead of inventing a second card");
  assert.equal(remoteWrites.list().length, 1);

  // A GRANTING question is never collapsed: two guards pushing from one tree are two handshakes.
  const push = () => remoteWrites.request({ kind: "push", worktree: "/tmp/tree", command: "git push origin b" });
  const one = push();
  const two = push();
  assert.notEqual(two.id, one.id, "one Allow once must not answer two pushes");
});

// ---- 2. a press records the choice and retires the card ------------------------------------------------

test("a press on a live ask records the choice and takes the card away at once", (t) => {
  const { remoteWrites } = stores(t);
  // A panel question: its asker is this process, so it is answerable for as long as it is pending.
  const req = remoteWrites.request({
    kind: "wave",
    title: 'Delete wave "W6"',
    command: 'delete wave "W6"',
    allowed: ["once", "deny"],
    grants: false,
    resume: async () => ({ ok: true }),
  });
  assert.equal(remoteWrites.status(req.id).status, "pending");

  const out = remoteWrites.answer(req.id, "once");
  assert.equal(out.ok, true);
  assert.equal(out.choice, "once");
  assert.equal(remoteWrites.list().length, 0, "the press is the whole answer: the card is gone");
  assert.deepEqual(
    { status: remoteWrites.status(req.id).status, choice: remoteWrites.status(req.id).choice },
    { status: "answered", choice: "once" },
    "and the choice is recorded for the asker",
  );

  // The page's half: the same press retires the card and leaves the receipt that says what was decided, rather
  // than waiting for a frame or for the window's own clock.
  const pending = new Map([[req.id, { command: 'delete wave "W6"', kind: "wave" }]]);
  const decided = new Map();
  dock.retireAnsweredAsk({ pending, decided }, { id: req.id, choice: "once", kind: "wave" });
  assert.equal(pending.size, 0);
  assert.equal(decided.get(req.id).choice, "once");
  assert.equal(decided.get(req.id).command, 'delete wave "W6"');
});

test("a live ask cannot be dismissed: its asker is still waiting", (t) => {
  const { remoteWrites } = stores(t);
  const req = remoteWrites.request({ kind: "push", worktree: "/tmp/tree", command: "git push origin b" });
  const out = remoteWrites.dismiss(req.id, { by: "reader" });
  assert.equal(out.ok, false);
  assert.match(out.error, /still waiting/);
  assert.equal(remoteWrites.list().length, 1, "the question stays answerable");
});

// ---- 3. an ask whose asker is gone says so, and offers dismissal ---------------------------------------

test("a guard ask nobody polls turns into an orphan, and a press on it is refused by name", (t) => {
  const { remoteWrites, spend } = stores(t);
  // No `resume`: the asker is a separate process, and its poll of the status route is its sign of life.
  const req = remoteWrites.request({ kind: "push", worktree: "/tmp/tree", command: "git push origin b" });

  // Alive: the guard polls, so the card stays answerable even past the silence window.
  spend(15_000);
  remoteWrites.poll(req.id);
  spend(15_000);
  assert.equal(remoteWrites.askerGone(req.id), false, "a polling asker is alive");
  assert.equal(remoteWrites.list()[0].orphaned, false);

  // The guard dies: no poll for longer than the window.
  spend(20_001);
  assert.equal(remoteWrites.list()[0].orphaned, true, "the snapshot says the asker is gone");
  const out = remoteWrites.answer(req.id, "once");
  assert.equal(out.ok, false);
  assert.equal(out.askerGone, true, "the press says the asker is gone instead of pressing and doing nothing");
  assert.match(out.error, /asker is gone/);
  assert.equal(remoteWrites.list().length, 1, "nothing was granted, and nothing was recorded");
  assert.equal(remoteWrites.status(req.id).choice, null);

  // Dismiss settles the ask by its own word, not as the reader's verdict on the write.
  const dismissed = remoteWrites.dismiss(req.id, { by: "reader" });
  assert.equal(dismissed.ok, true);
  assert.equal(remoteWrites.list().length, 0);
  assert.equal(remoteWrites.status(req.id).by, "dismissed");
  assert.equal(remoteWrites.status(req.id).choice, "deny");
});

test("a transport ask is alive while it is polled and an orphan when the polling stops", (t) => {
  const { approvals, spend } = stores(t);
  const req = approvals.present({ request_id: "req_9", command: "git push --force" });

  // The plugin polls every second or two; one poll inside the window keeps the request answerable.
  spend(15_000);
  assert.deepEqual(approvals.poll("req_9"), { status: "pending", choice: null });
  spend(15_000);
  assert.equal(approvals.askerGone("req_9"), false);
  assert.equal(approvals.list()[0].orphaned, false);

  // The plugin goes away.
  spend(20_001);
  assert.equal(approvals.list()[0].orphaned, true);
  const refused = approvals.answer("req_9", "once");
  assert.equal(refused.ok, false);
  assert.equal(refused.askerGone, true);
  assert.equal(approvals.list().length, 1);
  assert.equal(req.requestId, "req_9", "the record names the request id the answer route addresses");

  const dismissed = approvals.dismiss("req_9", "reader");
  assert.equal(dismissed.ok, true);
  assert.equal(approvals.list().length, 0);
});

test("the sweep announces an orphan once, so the page flips its card without waiting for a snapshot", (t) => {
  const { remoteWrites, events, spend } = stores(t);
  const req = remoteWrites.request({ kind: "push", worktree: "/tmp/tree", command: "git push origin b" });
  spend(20_001);
  remoteWrites.sweep();
  remoteWrites.sweep();
  const said = events.filter((evt) => evt.type === "remote-write-orphaned" && evt.id === req.id);
  assert.equal(said.length, 1, "the page is told once, and the card is not rebuilt every 5 s");
});

// ---- 4. an orphaned ask draws no Allow or Deny --------------------------------------------------------

test("an orphaned panel card draws one Dismiss and no choices", () => {
  const html = dock.remoteWriteBoxHtml({
    id: "rw_orphan",
    requestId: "rw_orphan",
    kind: "push",
    title: "tree wants to push",
    command: "git push origin feature/b",
    allowed: ["once", "session", "always", "deny"],
    deadline: Date.now() + 300_000,
    timeoutSeconds: 300,
    asker: "guard",
    orphaned: true,
  });
  assert.match(html, /data-dismiss-ask="rw_orphan"/);
  assert.match(html, /data-ask-id="rw_orphan"/);
  assert.match(html, /the asker is gone/);
  assert.doesNotMatch(html, /data-approve/, "no choice button of any kind");
  assert.doesNotMatch(html, /btn-approve/, "and no Allow once / Deny control");
  assert.doesNotMatch(html, /data-approval-choice/);
  assert.doesNotMatch(html, /ta-foot/, "an orphan has no countdown: its window is not a handshake either");
});

test("an orphaned transport card draws one Dismiss and no choices", () => {
  const html = dock.approvalCard({
    id: "ap_orphan",
    requestId: "ap_orphan",
    command: "rm -rf build",
    allowed: ["once", "deny"],
    deadline: Date.now() + 60_000,
    receivedAt: "2026-12-03T20:00:00.000Z",
    asker: "transport",
    orphaned: true,
  });
  assert.match(html, /data-dismiss-ask="ap_orphan"/);
  assert.match(html, /data-ask-feed="approval"/);
  assert.doesNotMatch(html, /data-approval-choice/);
  assert.doesNotMatch(html, /btn-approve/);
});

test("a live card still draws its choices, so the orphan branch did not swallow the normal one", () => {
  const html = dock.remoteWriteBoxHtml({
    id: "rw_live",
    requestId: "rw_live",
    kind: "push",
    command: "git push origin feature/b",
    allowed: ["once", "deny"],
    deadline: 0,
    asker: "guard",
    orphaned: false,
  });
  assert.match(html, /data-approve="rw_live"/);
  assert.match(html, /data-choice="once"/);
  assert.doesNotMatch(html, /data-dismiss-ask/);
});

// ---- 5. a card named for a BASE reads as a base question (queue row 1684) ------------------------------
// The reader was shown two of these beside each other, both headed "a push from this worktree:
// agent-worktree-gui is local-only", both badged CHANGES THINGS, both saying "1 harmless step: before" - and asked
// why the panel wanted to stash things on their main checkout. Nothing was being pushed: the record grants nothing
// and asks which commit a new tree should start from. So the fresh-base ask has its own head and its own body now,
// and the push guard's card is untouched for a real push. Both are rendered here from the same dock, side by side.

// The record lib/jobs.js raises, as lib/remote-writes.js publishes it: `kind` fresh-base, `grants: false`, the
// record's own title, and a description whose first sentence is the comparison's finding.
function freshBaseRecord(over = {}) {
  return {
    id: "rw_fresh_1",
    requestId: "rw_fresh_1",
    kind: "fresh-base",
    worktree: "/w/agent-worktree-gui",
    project: "agent-worktree-gui",
    branch: "main",
    remote: "origin",
    title: "agent-worktree-gui: main is not fresh - choose the base the new tree starts from",
    command: "before cutting from main in agent-worktree-gui: compare the checkout with origin/main",
    description:
      'the checkout is 2 commits behind origin/main and carries 1 uncommitted file. There are 2 commit(s) to take and 0 of the checkout\'s own, with 1 uncommitted file(s). "stash the checkout\'s changes, fast-forward it, then cut", "leave the checkout alone and cut from the remote\'s main", or "cancel - cut nothing".',
    allowed: ["stash-ff", "cut-from-remote", "cancel"],
    deadline: 0,
    timeoutSeconds: 300,
    grants: false,
    asker: "panel",
    ...over,
  };
}

test("a fresh-base card says what it is: its own head and a body naming the checkout, the base and the three answers", () => {
  const html = dockWithSummary.remoteWriteBoxHtml(freshBaseRecord());
  // The card's text as a reader reads it: `esc` writes an apostrophe as an entity, and the words are what is tested.
  const text = html.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const head = text.slice(text.indexOf('class="ta-head mono">'), text.indexOf("</div>", text.indexOf('class="ta-head mono">')));
  assert.match(
    head,
    /agent-worktree-gui: main is not fresh - choose the base the new tree starts from/,
    "the head is the record's own title, which asks a base question",
  );
  // THE GUARD'S SENTENCE IS NOT ON THIS CARD, in any of its words: it was the defect.
  assert.doesNotMatch(text, /a push from this worktree/);
  assert.doesNotMatch(text, /is local-only/);
  assert.doesNotMatch(text, /local-only/);
  assert.doesNotMatch(text, /push/, "a base question is not a push, and says no such word");
  // THE BODY: the checkout it is about, the base it is compared with, the finding, and what an answer does.
  assert.match(text, /checkout {2}\/w\/agent-worktree-gui/);
  assert.match(text, /base {6}main, compared with origin\/main/);
  assert.match(text, /why {7}the checkout is 2 commits behind origin\/main and carries 1 uncommitted file/);
  assert.match(text, /this card picks the commit the new tree starts from/);
  assert.match(text, /writes nothing to origin\/main and touches no/);
  assert.match(text, /branch, file or stash until you answer/);
  for (const [choice, line] of [
    ["stash-ff", "moves the checkout's uncommitted files into a git stash, fast-forwards main, then cuts"],
    ["cut-from-remote", "leaves the checkout and its files exactly as they are, and cuts from the remote's main"],
    ["cancel", "cuts nothing - the row goes back to the queue as it was"],
  ]) {
    assert.match(text, new RegExp(`data-rw-fresh-line="${choice}">${choice} - `), `each answer carries its own line: ${choice}`);
    assert.equal(text.includes(line), true, `the line for ${choice} says what it does`);
    assert.match(html, new RegExp(`data-choice="${choice}"`), `${choice} is still the answer the record is resumed with`);
  }
  // NO DERIVED COMMAND SUMMARY: "1 harmless step: before" was the summary reading a sentence as a program.
  assert.doesNotMatch(html, /data-ta-summary/, "the command summary is not drawn for a card with no command");
  assert.equal(html.includes(SUMMARY_MARK), false);
  assert.doesNotMatch(text, /before cutting from main in agent-worktree-gui: compare the checkout/);
});

test("the push card keeps the guard's own head and its summary, for a real push", () => {
  const html = dockWithSummary.remoteWriteBoxHtml({
    id: "rw_push_9",
    requestId: "rw_push_9",
    kind: "push",
    project: "agent-worktree-gui",
    worktree: "/w/agent-worktree-gui/.worktrees/t",
    branch: "feature/b",
    command: "git push -u origin feature/b",
    allowed: ["once", "session", "always", "deny"],
    deadline: 0,
    timeoutSeconds: 300,
    asker: "guard",
  });
  assert.match(html, /a push from this worktree: agent-worktree-gui is local-only/, "the guard's sentence, unchanged");
  assert.match(html, /<pre class="ta-cmd mono">git push -u origin feature\/b<\/pre>/, "the command is still the card's face");
  assert.equal(html.includes(SUMMARY_MARK), true, "and a real command still gets its derived step summary");
  for (const choice of ["once", "session", "always", "deny"]) assert.match(html, new RegExp(`data-choice="${choice}"`));
  const titles = html.match(/title="allow this one write[^"]*"/);
  assert.ok(titles, "the push card's own choice tooltips are still there");
});

test("a fresh-base card nobody answered says no base was chosen, not that a write was denied", () => {
  const late = freshBaseRecord({ deadline: Date.now() - 1000 });
  const html = dock.remoteWriteBoxHtml(late);
  assert.match(html, /no base was chosen and nothing was cut/);
  assert.match(html, /the checkout is exactly as it was, and no tree was cut/);
  assert.doesNotMatch(html, /this write has been denied/);
  assert.doesNotMatch(html, /nothing was pushed/);
  assert.doesNotMatch(html, /data-approve/, "an expired card offers no choice it can no longer take");
});

test("a base question whose asker is gone is still dismissed, never allowed", () => {
  const html = dock.remoteWriteBoxHtml(freshBaseRecord({ orphaned: true }));
  assert.match(html, /the asker is gone/);
  assert.match(html, /data-dismiss-ask="rw_fresh_1"/);
  assert.doesNotMatch(html, /data-approve/);
});

test("the receipt for a base answer is a base choice, not a remote write", () => {
  const html = dock.remoteWriteDecidedHtml({ id: "rw_fresh_1x", kind: "fresh-base", choice: "cut-from-remote" });
  assert.match(html, /<span class="rw-record-text">✓ fresh-base choice allowed cut-from-remote<\/span>/);
});
