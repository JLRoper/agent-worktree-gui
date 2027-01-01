// The permissions history: the store (lib/permissions-history.js), its route (routes/permissions-history.js) and its
// pure page half (public/core/permissions-history.js).
//
// What these pin down, in the order the brief names them: ONE RECORD PER REQUEST (a replay cannot erase a decision), the
// THREE STATES (open, answered, expired, and that an expiry is never drawn as a choice somebody made), the LIVE COUNT
// (only requests the panel can still answer), the RESTART (the file is re-read, never re-derived) and the CAP (50 drawn
// of 137 kept, with the total always the store's own).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { PERMISSION_REASK_LINE, PermissionsHistory, PERMISSIONS_HISTORY_KEEP, permissionReaskQuoteCheck, permissionReaskText, permissionsHistoryEntry, waitedMs } from "../lib/permissions-history.js";
import { createPermissionsHistoryRoutes } from "../routes/permissions-history.js";
import "../public/core/permissions-history.js";

const Core = globalThis.wtPermissionsHistory;
const iso = (ms) => new Date(ms).toISOString();

function tempFile() {
  const dir = mkdtempSync(path.join(tmpdir(), "permissions-history-"));
  return { dir, file: path.join(dir, "permissions-history.json"), done: () => rmSync(dir, { recursive: true, force: true }) };
}

function ask(store, n, over = {}) {
  const at = Date.UTC(2026, 0, 1, 0, n);
  return store.ask({
    requestId: `req-${n}`,
    command: `git push origin branch-${n}`,
    description: "writes outside the worktree",
    patternKey: "git-push",
    thread: `thread-${n}`,
    agent: `agent ${n}`,
    tree: `tree-${n}`,
    runId: `run-${n}`,
    jobId: `job-${n}`,
    assistantId: "assistant-1",
    assistantName: "Assistant #1",
    choices: ["once", "session", "always", "deny"],
    timeoutSeconds: 600,
    receivedAt: iso(at),
    deadline: at + 595_000,
    ...over,
  });
}

// ---- ordering and one record per request ------------------------------------------------------------------------
test("one record per request, newest first, and a replay cannot erase a decision", () => {
  const s = new PermissionsHistory({});
  ask(s, 1);
  ask(s, 2);
  ask(s, 3);
  assert.deepEqual(s.list().entries.map((e) => e.seq), [3, 2, 1]);
  assert.deepEqual(s.list().entries.map((e) => e.requestId), ["req-3", "req-2", "req-1"]);

  // The same request, presented again while it is open: the record is updated in place, not duplicated.
  s.ask({ requestId: "req-2", command: "git push origin branch-2 --force", choices: ["once", "deny"] });
  const open = s.list().entries;
  assert.equal(open.length, 3, "a replay must not invent a second row for one request");
  assert.equal(open.find((e) => e.requestId === "req-2").command, "git push origin branch-2 --force");
  assert.deepEqual(open.find((e) => e.requestId === "req-2").choices, ["once", "deny"]);

  // Answered, then replayed: the decision stands. A host id is unique per request, and a replay of a settled one is
  // the same request arriving again, not a new question.
  s.answered("req-2", { choice: "once", by: "reader", at: iso(Date.UTC(2026, 0, 1, 1)) });
  s.ask({ requestId: "req-2", command: "something else", choices: ["deny"] });
  const settled = s.list().entries.find((e) => e.requestId === "req-2");
  assert.equal(settled.status, "answered");
  assert.equal(settled.choice, "once");
  assert.equal(settled.command, "git push origin branch-2 --force");
});

// ---- answered ----------------------------------------------------------------------------------------------------
test("an answer records the choice, who and when, and a second answer cannot double-record", () => {
  const s = new PermissionsHistory({});
  ask(s, 1);
  const at = iso(Date.UTC(2026, 0, 1, 2, 0, 0));
  const first = s.answered("req-1", { choice: "session", by: "reader", at });
  assert.equal(first.status, "answered");
  assert.equal(first.choice, "session");
  assert.equal(first.answeredBy, "reader");
  assert.equal(first.answeredAt, at);
  assert.equal(first.closedWhy, "");

  // A second press, an instant later, with a different choice: the first decision is the record.
  const second = s.answered("req-1", { choice: "deny", by: "reader", at: iso(Date.UTC(2026, 0, 1, 2, 0, 5)) });
  assert.equal(second.choice, "session");
  assert.equal(second.answeredAt, at);

  // No choice at all is not an answer.
  ask(s, 2);
  assert.equal(s.answered("req-2", { choice: "" }).status, "open");
});

test("an answer that loses the race to the expiry is not recorded as a decision", () => {
  const s = new PermissionsHistory({});
  ask(s, 1);
  s.expired("req-1", { why: "timed out", at: iso(Date.UTC(2026, 0, 1, 0, 10)) });
  const late = s.answered("req-1", { choice: "once", by: "reader" });
  assert.equal(late.status, "expired");
  assert.equal(late.choice, "");
  assert.equal(late.answeredBy, "");
});

// ---- expired -----------------------------------------------------------------------------------------------------
test("an expiry is its own word, with a reason and a time, and never reads as a deny somebody chose", () => {
  const s = new PermissionsHistory({});
  ask(s, 1);
  const at = iso(Date.UTC(2026, 0, 1, 0, 10));
  const row = s.expired("req-1", { why: "timed out", at });
  assert.equal(row.status, "expired");
  assert.equal(row.closedWhy, "timed out");
  assert.equal(row.closedAt, at);
  assert.equal(row.choice, "");
  assert.equal(row.answeredBy, "");
  // The host's fail-closed rule sends `deny` to the waiting caller; that is the HOST's word, not this record's.
  assert.notEqual(row.choice, "deny");

  // An unknown word falls back to the only cause the panel can always prove.
  ask(s, 2);
  assert.equal(s.expired("req-2", { why: "someone felt like it" }).closedWhy, "timed out");

  // A row that was answered never turns into an expiry.
  ask(s, 3);
  s.answered("req-3", { choice: "once", by: "reader", at });
  assert.equal(s.expired("req-3", { why: "timed out" }).status, "answered");
});

// ---- reconcile: the restart, and the request the gateway dropped --------------------------------------------------
test("reconcile expires only what nobody can answer, and names the reason the row can prove", () => {
  const s = new PermissionsHistory({});
  ask(s, 1, { deadline: Date.UTC(2026, 0, 1, 1) });
  ask(s, 2, { deadline: Date.UTC(2026, 0, 2) });
  ask(s, 3);
  s.answered("req-3", { choice: "deny", by: "reader" });
  // Only req-2 is still live; req-1's deadline is long past.
  const changed = s.reconcile(["req-2"], { at: Date.UTC(2026, 0, 1, 5) });
  assert.equal(changed, 1, "only the one open row nobody can answer is settled");
  const rows = s.list().entries;
  assert.equal(rows.find((e) => e.requestId === "req-1").status, "expired");
  assert.equal(rows.find((e) => e.requestId === "req-1").closedWhy, "timed out");
  // Stamped at the DEADLINE, because that is when the window closed.
  assert.equal(rows.find((e) => e.requestId === "req-1").closedAt, iso(Date.UTC(2026, 0, 1, 1)));
  assert.equal(rows.find((e) => e.requestId === "req-2").status, "open");
  // The answered row keeps its decision and its time.
  assert.equal(rows.find((e) => e.requestId === "req-3").status, "answered");
  assert.equal(rows.find((e) => e.requestId === "req-3").choice, "deny");

  // Nothing live at all is the restart case: every open row is expired rather than looking answerable.
  ask(s, 4);
  s.reconcile([], { why: "the panel restarted", at: Date.UTC(2026, 0, 1, 6) });
  const after = s.list().entries.find((e) => e.requestId === "req-2");
  assert.equal(after.status, "expired");
  assert.equal(after.closedWhy, "the panel restarted");
});

// ---- the file: a restart re-reads it -----------------------------------------------------------------------------
test("the record survives a restart: the file is re-read, with the decisions and the expiries intact", () => {
  const tmp = tempFile();
  try {
    const first = new PermissionsHistory({ file: tmp.file });
    ask(first, 1);
    ask(first, 2);
    first.answered("req-1", { choice: "always", by: "reader", at: iso(Date.UTC(2026, 0, 1, 3)) });
    first.expired("req-2", { why: "timed out", at: iso(Date.UTC(2026, 0, 1, 4)) });
    const onDisk = JSON.parse(readFileSync(tmp.file, "utf8"));
    assert.equal(onDisk.version, 1);
    assert.equal(onDisk.entries.length, 2);

    // A NEW store over the same file is the restart: nothing in memory travels across.
    const second = new PermissionsHistory({ file: tmp.file });
    assert.equal(second.count(), 2);
    const rows = second.list().entries;
    const answered = rows.find((e) => e.requestId === "req-1");
    const expired = rows.find((e) => e.requestId === "req-2");
    assert.equal(answered.status, "answered");
    assert.equal(answered.choice, "always");
    assert.equal(answered.answeredAt, iso(Date.UTC(2026, 0, 1, 3)));
    assert.equal(expired.status, "expired");
    assert.equal(expired.closedWhy, "timed out");
    assert.equal(expired.closedAt, iso(Date.UTC(2026, 0, 1, 4)));
    // The next request keeps counting from the file's own sequence, so a seq is never reused.
    ask(second, 9);
    assert.equal(second.find("req-9").seq, 3);
  } finally {
    tmp.done();
  }
});

test("the store is bounded by its own cap, and keeps the newest", () => {
  const tmp = tempFile();
  try {
    const s = new PermissionsHistory({ file: tmp.file, keep: 3 });
    for (let n = 1; n <= 5; n += 1) ask(s, n);
    assert.equal(s.count(), 3);
    assert.deepEqual(s.list().entries.map((e) => e.requestId), ["req-5", "req-4", "req-3"]);
    assert.ok(PERMISSIONS_HISTORY_KEEP >= 100);
  } finally {
    tmp.done();
  }
});

// ---- the route ---------------------------------------------------------------------------------------------------
function routeHarness({ live = [], now = Date.UTC(2026, 0, 1, 2), jobs = null, sendReask = null, authorised = null, config = {} } = {}) {
  const store = new PermissionsHistory({});
  const calls = [];
  const approvals = { list: () => live };
  const handler = createPermissionsHistoryRoutes({
    approvals,
    permissions: store,
    describe: (thread) => (thread === "thread-1" ? { runId: "run-1", jobId: "job-1", agent: "the agent", tree: "branch-1" } : {}),
    nameForAssistant: (id) => (id === "assistant-1" ? "Assistant One" : null),
    jobs,
    sendReask,
    readBody: async (req) => (typeof req.body === "string" ? JSON.parse(req.body) : req.body || {}),
    authorised,
    config,
    sendJson: (res, status, body) => calls.push({ status, body }),
    now: () => now,
  });
  const get = (query = "") =>
    handler({ method: "GET", url: `/api/permissions/history${query}` }, {}, "/api/permissions/history", new URL(`http://x/api/permissions/history${query}`));
  const post = (body, { token = "" } = {}) =>
    handler(
      { method: "POST", url: "/api/permissions/reask", body: JSON.stringify(body), headers: token ? { "x-panel-token": token } : {} },
      {},
      "/api/permissions/reask",
      new URL("http://x/api/permissions/reask"),
    );
  return { store, calls, get, post, handler };
}

// The job store the re-ask guards read: one thread the panel still holds, and a busyFor the test can switch.
function reaskJobs({ held = false, threads = ["thread-1"], running = [] } = {}) {
  return {
    list: () => [],
    firstOfThread: (t) => (threads.includes(String(t)) ? { thread: String(t) } : null),
    busyFor: (t) => (held ? { held: true, by: running.length ? running : [{ id: "job-live", status: "running" }], where: "thread" } : { held: false }),
    onLog: () => {},
  };
}

test("the route counts only requests the panel can still answer, and settles the rest", () => {
  const now = Date.UTC(2026, 0, 1, 2);
  const live = [
    { id: "req-1", command: "git push origin branch-1", allowed: ["once", "deny"], thread: "thread-1", deadline: now + 60_000, timeoutSeconds: 600 },
    { id: "req-2", command: "git push origin branch-2", allowed: ["once", "deny"], thread: "thread-2", deadline: now - 1, timeoutSeconds: 600 },
  ];
  const h = routeHarness({ now, live });
  ask(h.store, 1, { deadline: now + 60_000 });
  ask(h.store, 2, { deadline: now - 1 });
  ask(h.store, 3, { deadline: now + 60_000 });
  h.store.answered("req-3", { choice: "once", by: "reader", at: iso(now - 1000) });
  h.calls.length = 0;
  h.get();
  const { status, body } = h.calls[0];
  assert.equal(status, 200);
  assert.equal(body.outstanding, 1, "a request past its deadline is not counted as waiting");
  assert.equal(body.pending.length, 1);
  assert.equal(body.pending[0].id, "req-1");
  assert.equal(body.pending[0].runId, "run-1", "the live row carries the run it belongs to");
  assert.equal(body.pending[0].choices.length, 2, "the route offers exactly the choices the host allowed");
  assert.equal(body.pending[0].assistantName, "Assistant One");
  const expired = body.entries.find((e) => e.requestId === "req-2");
  assert.equal(expired.status, "expired");
  assert.equal(expired.closedWhy, "timed out");
  assert.equal(body.entries.find((e) => e.requestId === "req-3").status, "answered");
});

test("the snapshot half of the badge: one per live request, a closed window counting nothing", () => {
  const now = Date.UTC(2026, 0, 1, 2);
  // The shape /api/state carries in `approvals` (lib/approvals.js `list()`): one entry per live request, keyed by id.
  const snapshot = [
    { id: "req-1", thread: "thread-1", deadline: now + 60_000 },
    { id: "req-2", thread: "thread-2", deadline: now + 30_000 },
    { id: "req-3", thread: "thread-3", deadline: now - 1 }, // past its deadline: the gateway has already denied it
    { id: "", thread: "thread-4", deadline: now + 60_000 }, // no id, so nothing could ever answer it
  ];
  assert.equal(Core.openCount(snapshot, now), 2, "two windows are still open; the expired one and the id-less one count nothing");
  // The page keeps the snapshot in a Map, so the same reading has to hold for the map's values.
  const map = new Map(snapshot.map((r) => [r.id, r]));
  assert.equal(Core.openCount([...map.values()], now), 2);
  // A frame that carries the same request twice is still one question.
  assert.equal(Core.openCount([...snapshot, snapshot[0]], now), 2);
  // A request with no deadline at all is waiting (the panel never gave it a window to expire on).
  assert.equal(Core.openCount([{ id: "req-9", deadline: 0 }], now), 1);
  // Nothing waiting, and a snapshot that has not arrived, both read zero rather than throwing.
  assert.equal(Core.openCount([], now), 0);
  assert.equal(Core.openCount(null, now), 0);
});

// ---- the header button's number: two feeds, one number ---------------------------------------------------------
// The badge is painted by public/permissions-history.js `permissionsPendingCount`, and that function has TWO feeds:
// /api/state's `approvals` map (the CLI transport, applied by public/settings.js) and the permissions route's
// `outstanding` (the transport, a run parked on an approval, and the panel's own permission cards). A run-parked
// approval never reaches the map - measured 2026-11-26, a live "waiting on you" card beside a badge with no number -
// so the button paints the larger of the two. It is never their sum: the route already counts the transport, so one
// request on both feeds is one question. These drive the SHIPPED page file in a vm, with the shipped core half beside
// it, because a browser check alone let the contract rot into an impossible assertion once already.
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

function pageHalf() {
  const context = vm.createContext({
    console,
    window: { addEventListener() {} },
    document: {
      addEventListener() {},
      hidden: false,
      getElementById: () => null,
      createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {} }),
    },
    localStorage: { getItem: () => null, setItem() {} },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  vm.runInContext(read("public/core/permissions-history.js"), context, { filename: "public/core/permissions-history.js" });
  vm.runInContext(
    `${read("public/permissions-history.js")}
globalThis.__ph = {
  permissionsPendingCount,
  // Both feeds at once, built in THIS realm so the page's instanceof Map holds.
  setFeeds(route, rows, seen) {
    permissionsHist.pendingCount = route;
    state = { approvalsSeen: { count: seen, ids: [] }, approvals: new Map(rows.map((r) => [r.id, r])) };
  },
  noSnapshot() { state = undefined; },
};`,
    context,
    { filename: "public/permissions-history.js" },
  );
  return context.__ph;
}

test("the badge paints the larger of the route's count and the snapshot's, so neither feed can hide a request", () => {
  const page = pageHalf();
  // The page reads its own clock, so the fixture's windows are measured from now: a fixed date would be in the past.
  const now = Date.now();
  const open = (id) => ({ id, deadline: now + 60_000 });
  const closed = (id) => ({ id, deadline: now - 1 });

  page.noSnapshot();
  assert.equal(page.permissionsPendingCount(), 0, "no snapshot and no route read is zero, not a throw");

  // The route alone: a run parked on an approval is never on the transport's map.
  page.setFeeds(1, [], 0);
  assert.equal(page.permissionsPendingCount(), 1, "a request only the route knows about is still on the badge");

  // The snapshot alone: the first frame can carry a request before the route's read lands.
  page.setFeeds(0, [open("req-1")], 1);
  assert.equal(page.permissionsPendingCount(), 1, "a request only the snapshot carries is on the badge too");

  // Both feeds, the same two requests: the larger, never the sum.
  page.setFeeds(2, [open("req-1"), open("req-2")], 2);
  assert.equal(page.permissionsPendingCount(), 2, "two requests on both feeds are two questions, not four");

  // A closed window counts nothing on the snapshot half, and the route's two still stand.
  page.setFeeds(2, [open("req-1"), closed("req-2")], 2);
  assert.equal(page.permissionsPendingCount(), 2, "the snapshot's closed window is not added to the route's two");
});

test("the route's limit is a render cap, never a filter on the total", () => {
  const h = routeHarness();
  for (let n = 1; n <= 60; n += 1) ask(h.store, n);
  h.get("?limit=50");
  const body = h.calls.at(-1).body;
  assert.equal(body.entries.length, 50);
  assert.equal(body.total, 60, "the total is the store's own, not the page it drew");
  h.get();
  assert.equal(h.calls.at(-1).body.entries.length, 60);
});

test("the route refuses anything but GET", async () => {
  const h = routeHarness();
  await h.handler({ method: "POST", url: "/api/permissions/history" }, {}, "/api/permissions/history", new URL("http://x/api/permissions/history"));
  assert.equal(h.calls.at(-1).status, 405);
});

// ---- the re-ask: the store's one-send record --------------------------------------------------------------------
test("the re-ask body quotes the stored request and every choice, byte for byte", () => {
  const entry = {
    seq: 1,
    command: "git push origin branch-1\nwith a second line and `a fence`",
    choices: ["once", "deny"],
  };
  const text = permissionReaskText(entry);
  assert.ok(text.startsWith(PERMISSION_REASK_LINE), "the reader's line opens the body");
  assert.ok(text.includes(entry.command), "the request is carried byte for byte, newline and all");
  assert.ok(text.includes("- once") && text.includes("- deny"), "the choices the host offered are carried");
  assert.deepEqual(permissionReaskQuoteCheck(entry, text), { ok: true, missing: [] });
  // A display line that folded the newline away is NOT a quote: the check names what it lost.
  const folded = text.replace(entry.command, entry.command.replace(/\n/g, " "));
  assert.equal(permissionReaskQuoteCheck(entry, folded).ok, false);
  assert.equal(permissionReaskText({ command: "  " }), "", "a record with no request text has nothing to send");
});

test("a re-ask is claimed once, recorded on the request, and survives a restart", () => {
  const tmp = tempFile();
  try {
    const s = new PermissionsHistory({ file: tmp.file });
    ask(s, 1);
    s.expired("req-1", { why: "timed out", at: iso(Date.UTC(2026, 0, 1, 0, 10)) });
    const entry = s.find("req-1");
    assert.equal(entry.reask, null, "a fresh record carries no re-ask");

    assert.deepEqual(s.beginReask(entry), { ok: true });
    // A second press while the first is still in flight is refused by the claim, not by a round trip.
    assert.equal(s.beginReask(entry).ok, false);
    assert.equal(s.beginReask(entry).pending, true);
    // A send that was refused releases the claim and records nothing.
    s.abandonReask(entry);
    assert.equal(entry.reask, null);
    assert.equal(s.beginReask(entry).ok, true);

    const at = iso(Date.UTC(2026, 0, 1, 0, 12));
    const rec = s.finishReask(entry, { at, jobId: "job-2", thread: "thread-1", text: "the body" });
    assert.equal(rec.at, at);
    assert.equal(rec.jobId, "job-2");
    assert.equal(rec.chars, 8);
    assert.equal(rec.sha256.length, 64);
    // The durable record is the one-send rule: no later press may send again.
    assert.equal(s.beginReask(entry).ok, false);
    assert.equal(s.beginReask(entry).reask.jobId, "job-2");

    // The restart re-reads the record, so a press after it is still refused.
    const second = new PermissionsHistory({ file: tmp.file });
    const back = second.find("req-1");
    assert.equal(back.reask.at, at);
    assert.equal(back.reask.jobId, "job-2");
    assert.equal(second.beginReask(back).ok, false);
  } finally {
    tmp.done();
  }
});

// ---- the route's re-ask: each refusal has its own sentence, and the success sends once -------------------------
function reaskHarness({ status = "expired", thread = "thread-1", jobs = null, send = null, store = null } = {}) {
  const sent = [];
  const h = routeHarness({
    jobs: jobs || reaskJobs(),
    sendReask:
      send ||
      (async (payload) => {
        sent.push(payload);
        return { ok: true, job: { id: "job-2" }, at: iso(Date.UTC(2026, 0, 1, 2, 0, 1)) };
      }),
  });
  const s = store || h.store;
  if (store && store !== h.store) h.store.entries = s.entries;
  ask(s, 1, { thread, jobId: "job-1", choices: ["once", "deny"] });
  if (status === "expired") s.expired("req-1", { why: "timed out", at: iso(Date.UTC(2026, 0, 1, 0, 10)) });
  if (status === "answered") s.answered("req-1", { choice: "once", by: "reader", at: iso(Date.UTC(2026, 0, 1, 0, 10)) });
  return { h, store: s, sent };
}

test("the re-ask success posts one turn into the asking session and records the press", async () => {
  const { h, store, sent } = reaskHarness();
  await h.post({ seq: 1 });
  const { status, body } = h.calls.at(-1);
  assert.equal(status, 202);
  assert.equal(body.ok, true);
  assert.equal(body.thread, "thread-1");
  assert.equal(body.job.id, "job-2");
  assert.equal(sent.length, 1, "exactly one turn was posted");
  assert.ok(sent[0].text.includes("git push origin branch-1"), "the body quotes the STORED request");
  assert.ok(sent[0].text.includes(PERMISSION_REASK_LINE));
  const entry = store.find("req-1");
  assert.equal(entry.reask.jobId, "job-2");
  assert.equal(entry.reask.thread, "thread-1");

  // A second press is refused in its own words and sends nothing again.
  await h.post({ seq: 1 });
  assert.equal(h.calls.at(-1).status, 409);
  assert.equal(h.calls.at(-1).body.code, "already_reasked");
  assert.equal(sent.length, 1, "one press, one send");
});

test("the re-ask refuses a panel with no history, in its own sentence", async () => {
  const h = routeHarness({ jobs: reaskJobs(), sendReask: async () => ({ ok: true }) });
  await h.post({ seq: 1 });
  assert.equal(h.calls.at(-1).status, 404);
  assert.equal(h.calls.at(-1).body.code, "no_history");
  assert.match(h.calls.at(-1).body.error, /keeps no permission history/);
});

test("the re-ask refuses a record that is not closed: still waiting and already answered say different things", async () => {
  const open = reaskHarness({ status: "open" });
  await open.h.post({ seq: 1 });
  assert.equal(open.h.calls.at(-1).status, 400);
  assert.equal(open.h.calls.at(-1).body.code, "still_open");
  assert.match(open.h.calls.at(-1).body.error, /still waiting/);
  assert.equal(open.sent.length, 0);

  const answered = reaskHarness({ status: "answered" });
  await answered.h.post({ seq: 1 });
  assert.equal(answered.h.calls.at(-1).status, 400);
  assert.equal(answered.h.calls.at(-1).body.code, "answered");
  assert.match(answered.h.calls.at(-1).body.error, /a choice was pressed/);
  assert.equal(answered.sent.length, 0);
});

test("the re-ask refuses a record this panel no longer holds", async () => {
  const { h } = reaskHarness();
  await h.post({ seq: 99 });
  assert.equal(h.calls.at(-1).status, 404);
  assert.equal(h.calls.at(-1).body.code, "no_record");
  assert.match(h.calls.at(-1).body.error, /no longer in the permissions history/);
});

test("the re-ask refuses while a run is live on the asking thread, and the press is not burned", async () => {
  const { h, store, sent } = reaskHarness({ jobs: reaskJobs({ held: true, running: [{ id: "job-live", status: "running" }] }) });
  await h.post({ seq: 1 });
  assert.equal(h.calls.at(-1).status, 409);
  assert.equal(h.calls.at(-1).body.code, "thread_busy");
  assert.match(h.calls.at(-1).body.error, /run is live/);
  assert.match(h.calls.at(-1).body.error, /job-live/);
  assert.equal(sent.length, 0, "nothing was sent into a live thread");
  assert.equal(store.find("req-1").reask, null, "the refusal released the claim");
  // The same press works once the run ends: the refusal did not spend the one send.
  const idle = routeHarness({ jobs: reaskJobs(), sendReask: async () => ({ ok: true, job: { id: "job-3" } }) });
  ask(idle.store, 1, { thread: "thread-1" });
  idle.store.expired("req-1", { why: "timed out" });
  await idle.post({ seq: 1 });
  assert.equal(idle.calls.at(-1).status, 202);
  assert.equal(idle.store.find("req-1").reask.jobId, "job-3");
});

test("the re-ask refuses a session the board no longer holds, and a record that names no thread", async () => {
  const gone = reaskHarness({ jobs: reaskJobs({ threads: [] }) });
  await gone.h.post({ seq: 1 });
  assert.equal(gone.h.calls.at(-1).status, 404);
  assert.equal(gone.h.calls.at(-1).body.code, "unknown_thread");
  assert.match(gone.h.calls.at(-1).body.error, /no longer on this board/);
  assert.equal(gone.sent.length, 0);

  const bare = reaskHarness({ thread: null });
  await bare.h.post({ seq: 1 });
  assert.equal(bare.h.calls.at(-1).status, 404);
  assert.equal(bare.h.calls.at(-1).body.code, "unknown_thread");
  assert.match(bare.h.calls.at(-1).body.error, /names no thread/);
});

test("the re-ask refuses a record with no request text, and anything but POST", async () => {
  const { h, store } = reaskHarness();
  store.find("req-1").command = "";
  await h.post({ seq: 1 });
  assert.equal(h.calls.at(-1).status, 400);
  assert.equal(h.calls.at(-1).body.code, "no_request");
  assert.match(h.calls.at(-1).body.error, /without a usable quote/);

  await h.handler({ method: "GET", url: "/api/permissions/reask" }, {}, "/api/permissions/reask", new URL("http://x/api/permissions/reask"));
  assert.equal(h.calls.at(-1).status, 405);
});

test("the re-ask checks the panel token when one is configured", async () => {
  const h = routeHarness({
    jobs: reaskJobs(),
    sendReask: async () => ({ ok: true }),
    authorised: (req, token) => String(req.headers?.["x-panel-token"] || "") === String(token || ""),
    config: { token: "secret" },
  });
  ask(h.store, 1, { thread: "thread-1" });
  h.store.expired("req-1", { why: "timed out" });
  await h.post({ seq: 1 });
  assert.equal(h.calls.at(-1).status, 403);
  await h.post({ seq: 1 }, { token: "secret" });
  assert.equal(h.calls.at(-1).status, 202);
});

// ---- the page's press: the landing, and the re-ask button -------------------------------------------------------
function fakeEl(over = {}) {
  return {
    style: {},
    dataset: {},
    hidden: false,
    isConnected: true,
    tabIndex: -1,
    offsetWidth: 1,
    offsetHeight: 1,
    textContent: "",
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    getAttribute: () => null,
    append() {},
    appendChild() {},
    focus() {},
    blur() {},
    click() {},
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    ...over,
  };
}

// A page that carries the SHIPPED permissions files, with the board, the banner and the DOM the press reads.
function landingPage({ turns = [], row = null, card = false } = {}) {
  const shown = [];
  const opened = [];
  const revealed = [];
  const convs = turns.length ? [{ thread: "thread-1", turns }] : [];
  const rows = new Map(row ? [["proj::worktrees/tree-1", row]] : []);
  const jobNode = card ? fakeEl() : null;
  const context = vm.createContext({
    console,
    window: { addEventListener() {} },
    document: {
      addEventListener() {},
      hidden: false,
      body: fakeEl(),
      getElementById: () => null,
      createElement: () => fakeEl(),
      querySelector: (sel) => (String(sel).includes(".job[data-thread=") ? jobNode : null),
      querySelectorAll: () => [],
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    CSS: { escape: (s) => String(s).replace(/["\\]/g, (c) => `\\${c}`) },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    state: { rows, collapsedJobs: new Set(), expanded: new Set(), expandedProjects: new Set(), collapsedRoots: new Set(), pinnedTurns: new Set() },
    conversations: () => convs,
    assistantSessionFor: () => null,
    hotRowFor: (thread) => (row && row.agentThread === thread ? row : null),
    hotOpenPath: (r) => opened.push(r),
    keyOf: (p, at) => `${p}::${at}`,
    flashRowMs: () => 10,
    showBanner: (m) => shown.push(m),
    showNote: () => {},
    renderConversation: () => {},
    apiFetch: async () => ({ ok: true, status: 202, json: async () => ({ ok: true }) }),
    wtTurnFold: { reveal: (...args) => revealed.push(args), PIN: "*" },
  });
  vm.runInContext(read("public/core/permissions-history.js"), context, { filename: "public/core/permissions-history.js" });
  vm.runInContext(
    `${read("public/permissions-history.js")}
globalThis.__ph = {
  setEntries(list) { permissionsHist.entries = list; },
  setApiFetch(fn) { apiFetch = fn; },
  openRow: permissionsHistoryOpenRow,
  rowHtml: permissionsHistoryRowHtml,
  reask: permissionsReask,
  reasking: () => permissionsHist.reasking,
};`,
    context,
    { filename: "public/permissions-history.js" },
  );
  return { page: context.__ph, shown, opened, revealed };
}

test("an expired press lands on the agent and the turn when this board still holds them", () => {
  const row = { project: "proj", path: "worktrees/tree-1", agentThread: "thread-1", branch: "branch-1" };
  const { page, shown, opened, revealed } = landingPage({ turns: [{ id: "turn-1" }], row, card: true });
  page.setEntries([{ seq: 1, status: "expired", thread: "thread-1", jobId: "turn-1", command: "git push origin branch-1", project: "proj", treePath: "worktrees/tree-1" }]);
  assert.equal(page.openRow(1), true, "the press reached a landing");
  assert.equal(opened.length, 1, "the project's worktree row was opened");
  assert.equal(revealed.length, 1, "the turn the request belongs to was revealed");
  assert.equal(shown.length, 0, "nothing was said about a turn the board holds");
});

test("an expired press says so in a banner when the board no longer holds the turn", () => {
  const { page, shown, opened } = landingPage({ turns: [], row: null, card: false });
  const command = "git push origin branch-1";
  page.setEntries([{ seq: 1, status: "expired", thread: "thread-1", jobId: "turn-1", command, project: "proj", treePath: "worktrees/tree-1" }]);
  assert.equal(page.openRow(1), true, "the press must not return false in silence");
  assert.equal(opened.length, 0, "there was no row to open");
  assert.equal(shown.length, 1, "the reader was told");
  assert.ok(shown[0].includes("git push origin branch-1"), "the banner names the request");
  assert.match(shown[0], /no longer holds/);
  assert.match(shown[0], /agent row is gone too/);
});

test("a record with no thread gets its own sentence, and still opens the tree it names", () => {
  const row = { project: "proj", path: "worktrees/tree-1", branch: "branch-1" };
  const { page, shown, opened } = landingPage({ turns: [], row, card: false });
  page.setEntries([{ seq: 1, status: "expired", thread: null, command: "git push origin branch-1", project: "proj", tree: "branch-1", treePath: "worktrees/tree-1" }]);
  assert.equal(page.openRow(1), true);
  assert.equal(opened.length, 1, "the tree the record names is opened instead of nothing");
  assert.equal(shown.length, 1);
  assert.match(shown[0], /no agent thread recorded/);
  assert.match(shown[0], /branch-1/);
});

test("an expired row draws one Re-ask button, and a re-asked row draws the record instead", () => {
  const { page } = landingPage();
  const asked = Date.now() - 120_000;
  const at = new Date(asked).toISOString();
  const fresh = page.rowHtml({ seq: 4, status: "expired", command: "git push x", askedAt: at, closedAt: new Date(asked + 60_000).toISOString() }, 0);
  assert.match(fresh, /data-ph-reask="4"/, "the expired row carries the button");
  assert.match(fresh, /Re-ask this request/);
  const used = page.rowHtml({ seq: 4, status: "expired", command: "git push x", askedAt: at, reask: { at: new Date(Date.now() - 60_000).toISOString(), jobId: "job-2" } }, 0);
  assert.doesNotMatch(used, /data-ph-reask/, "a re-asked row offers no second send");
  assert.match(used, /re-asked/);
  assert.match(used, /turn job-2/);
});

test("the Re-ask button disables in flight, and a second press sends nothing", async () => {
  const { page } = landingPage();
  page.setApiFetch(() => new Promise(() => {}));
  const btn = fakeEl({ dataset: { phReask: "7" }, textContent: "↻ Re-ask this request" });
  const inFlight = page.reask(btn);
  assert.equal(btn.disabled, true, "the button is disabled at the press");
  assert.equal(btn.textContent, "sending…");
  assert.equal(page.reasking().has(7), true);
  assert.equal(await page.reask(btn), false, "a second press while the first is out is a no-op");
  void inFlight;
});


// ---- the page's pure half ----------------------------------------------------------------------------------------
test("the page reads the three states, and an unknown status is never an answer", () => {
  assert.deepEqual(Core.STATES, ["open", "answered", "expired"]);
  assert.equal(Core.stateOf({ status: "open" }), "open");
  assert.equal(Core.stateOf({ status: "answered" }), "answered");
  assert.equal(Core.stateOf({ status: "expired" }), "expired");
  assert.equal(Core.stateOf({ status: "teleported" }), "expired");
  assert.equal(Core.stateOf({}), "open");
});

test("the list draws every open request first, the one closing soonest at the top", () => {
  const rows = [
    { seq: 1, status: "expired", deadline: 10, askedAt: iso(Date.UTC(2026, 0, 1, 0, 1)) },
    { seq: 2, status: "open", deadline: 90, askedAt: iso(Date.UTC(2026, 0, 1, 0, 2)) },
    { seq: 3, status: "answered", deadline: 20, askedAt: iso(Date.UTC(2026, 0, 1, 0, 3)) },
    { seq: 4, status: "open", deadline: 40, askedAt: iso(Date.UTC(2026, 0, 1, 0, 4)) },
  ];
  assert.deepEqual(Core.ordered(rows).map((r) => r.seq), [4, 2, 3, 1]);
});

test("the expired line counts from the ask and says its own word", () => {
  const asked = Date.UTC(2026, 0, 1, 0, 0);
  const row = { askedAt: iso(asked), closedAt: iso(asked + 4 * 60_000), closedWhy: "timed out" };
  assert.equal(Core.closedLine(row), "timed out after 4m");
  // A row with no closing time says the word and invents no span.
  assert.equal(Core.closedLine({ askedAt: iso(asked), closedWhy: "the panel restarted" }), "the panel restarted");
});

test("a choice prints the panel's own word for it, and the key when a host sends one it does not know", () => {
  assert.equal(Core.choiceText({ choice: "once" }), "Allow once (once)");
  assert.equal(Core.choiceText({ choice: "deny" }), "Deny (deny)");
  assert.equal(Core.choiceText({ choice: "for-a-week" }), "for-a-week");
  assert.equal(Core.choiceText({}), "");
});

test("the cap is honest: 50 drawn of 137, with the store's own total beside it", () => {
  const rows = Array.from({ length: 137 }, (_, i) => ({ seq: i + 1, status: "answered", choice: "once", askedAt: iso(Date.UTC(2026, 0, 1, 0, 0) + i * 1000) }));
  const cap = Core.capOf(rows);
  assert.equal(cap.shown, 50);
  assert.equal(cap.total, 137);
  assert.equal(cap.more, true);
  assert.equal(cap.foot, "showing 50 of 137");
  assert.equal(Core.capOf(rows, 200).foot, "showing all 137");
  assert.equal(Core.footText(0, 0), "no permission requests yet");
});

test("the names a row carries fall back instead of printing an empty cell", () => {
  const names = Core.namesOf({ thread: "thread-9", agent: "the agent", runId: "run-9" });
  assert.equal(names.agent, "the agent");
  assert.equal(names.thread, "thread-9");
  assert.equal(names.run, "run-9");
  assert.equal(names.tree, "(no tree)");
  const bare = Core.namesOf({});
  assert.equal(bare.agent, "an agent");
  assert.equal(bare.run, "no run recorded");
});

test("a row's exact request text survives the one-line copy", () => {
  assert.equal(Core.requestLine({ command: "git push origin x" }), "git push origin x");
  assert.equal(Core.requestLine({}), "(the request text was not recorded)");
  assert.equal(Core.policyLine({ policy: "writes outside the worktree" }), "writes outside the worktree");
});

test("the store's entry builder keeps the gateway's policy note and the host's choices", () => {
  const entry = permissionsHistoryEntry({ requestId: "r1", command: "rm -rf x", description: "destructive command", allowed: ["once", "deny"], timeoutSeconds: 0 });
  assert.equal(entry.policy, "destructive command");
  assert.deepEqual(entry.choices, ["once", "deny"]);
  assert.equal(entry.timeoutSeconds, null, "a 0 s window is deny-at-once, not a number to draw a countdown from");
  assert.equal(waitedMs({ askedAt: iso(1000), closedAt: iso(61_000) }), 60_000);
});

test("permissions popup requests a bounded page, re-fetches on Show all, and releases list DOM on close", async () => {
  const src = readFileSync(new URL("../public/permissions-history.js", import.meta.url), "utf8");
  const coreSrc = readFileSync(new URL("../public/core/permissions-history.js", import.meta.url), "utf8");
  const calls = [];
  const listNode = { innerHTML: "<div>row</div>", querySelector: () => null, querySelectorAll: () => [] };
  const footNode = { textContent: "" };
  const moreNode = { hidden: true, textContent: "" };
  const countNode = { textContent: "" };
  const popNode = {
    hidden: false,
    isConnected: true,
    style: {},
    classList: { add: () => {}, remove: () => {}, toggle: () => {} },
    querySelector: (sel) => ({ "#ph-list": listNode, "#ph-foot-text": footNode, "#ph-more": moreNode, "#ph-count": countNode }[sel] || null),
    querySelectorAll: () => [],
    setAttribute: () => {},
    focus: () => {},
    addEventListener: () => {},
    getBoundingClientRect: () => ({ right: 100, bottom: 50, left: 0, top: 0, width: 400, height: 300 }),
    offsetWidth: 400,
    offsetHeight: 300,
  };
  const btnNode = { setAttribute: () => {}, classList: { add: () => {}, remove: () => {} }, focus: () => {}, getBoundingClientRect: () => ({ right: 500, bottom: 40 }) };
  const ctx = {
    console,
    Date,
    Math,
    Number,
    String,
    Array,
    Boolean,
    Map,
    Set,
    JSON,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    CSS: { escape: (s) => String(s) },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    getComputedStyle: () => ({ zoom: "1" }),
    document: {
      hidden: false,
      activeElement: null,
      body: { append: () => {} },
      documentElement: {},
      getElementById: (id) => (id === "btn-permissions" ? btnNode : null),
      createElement: () => popNode,
      addEventListener: () => {},
      querySelectorAll: () => [],
      querySelector: () => null,
    },
    apiFetch: async (url) => {
      calls.push(String(url));
      const full = /limit=120/.test(String(url));
      const count = full ? 120 : 50;
      const entries = Array.from({ length: count }, (_, i) => ({ seq: 120 - i, status: "answered", choice: "once", command: `cmd ${i}`, askedAt: iso(Date.UTC(2026, 0, 1) + i * 1000) }));
      return { ok: true, status: 200, json: async () => ({ entries, pending: [], total: 120, kept: 120, outstanding: 0, cap: 400 }) };
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(coreSrc, ctx);
  vm.runInContext(src, ctx);
  const hist = vm.runInContext("permissionsHist", ctx);
  hist.el = popNode;

  await ctx.permissionsHistoryFetch();
  assert.equal(calls[0], "/api/permissions/history?limit=50");
  assert.equal(hist.entries.length, 50);
  assert.equal(hist.total, 120);
  assert.match(listNode.innerHTML, /ph-row/);

  ctx.permissionsHistoryShowAll();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls[1], "/api/permissions/history?limit=120");
  assert.equal(hist.entries.length, 120);

  ctx.permissionsHistoryClose();
  assert.equal(listNode.innerHTML, "", "closing clears rendered row DOM");
  assert.equal(hist.entries.length, 120, "cached entries remain intact for instant repaint");
  assert.equal(popNode.hidden, true);
});

test("permissions history route omits volatile `at` from ETag so unchanged polls answer 304", async () => {
  const { sendJson } = await import("../lib/http/respond.js");
  const { createServer, request } = await import("node:http");
  const store = new PermissionsHistory({});
  ask(store, 1);
  let tick = 0;
  const handle = createPermissionsHistoryRoutes({
    approvals: { list: () => [] },
    permissions: store,
    sendJson,
    now: () => Date.UTC(2026, 0, 1, 0, 5) + tick++ * 1000,
  });
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    void handle(req, res, url.pathname, url);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const fetchRaw = (p, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: p, method: "GET", headers }, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on("error", reject);
      req.end();
    });
  try {
    const r1 = await fetchRaw("/api/permissions/history?limit=1");
    assert.equal(r1.status, 200);
    assert.match(r1.headers.etag, /^W\/"[0-9a-f]{16}"$/);
    const r2 = await fetchRaw("/api/permissions/history?limit=1", { "if-none-match": r1.headers.etag });
    assert.equal(r2.status, 304);
    assert.equal(r2.body.length, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
