// The panel watchdog's alert, delivered by OWNER.
//
// WHAT THIS FILE IS THE CONTRACT FOR. The panel has ONE watchdog. Its announce used to be one turn on Assistant
// #1's page whatever queue or thread the run came from, and the line named nobody: a reader looking at #1's
// transcript could not tell whose row a LONG RUN was about, and the assistant whose queue held the row never saw
// it. Row #412 asked for the owner to be named; row #779 asked for the block itself to stop landing on #1's page
// for every alert. This file pins the routing, all of it:
//
//   1. every line names the OWNING assistant, resolved from the row's queue first and the job's thread after it -
//      never guessed, and "owner unknown" when nothing on the board can say;
//   2. the block is SAID on the owner's page, one say per page, and Assistant #1's page keeps it only for an owner
//      nobody resolved, an owner whose switch is off, or an owner with a non-empty escalateTo list;
//   3. the owner's escalateTo entries are an EXTRA set of recipients: they are woken, never said to, and the
//      escalation's #1 copy is the ledger;
//   4. one stored record per run, one alert id on every copy, one wake per assistant - so a later settle closes
//      the one record its page points at.
//
// The assistant is driven directly, with `say` captured and the wake queue inspected: the routing decision is what
// is under test, not the HTTP route or the turn the wake would eventually send.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { PRIMARY_ASSISTANT, threadFor } from "../lib/assistants.js";
import { sweepBoard } from "../lib/panel-watch.js";

const T0 = Date.parse("2026-11-28T03:40:00.000Z");
const MINUTE = 60_000;
const iso = (ms = 0) => new Date(T0 + ms).toISOString();
const TREE = "/repo/.worktrees/row-401-investigate";
const THREE = [
  { id: "assistant-1", name: "Assistant #1", threadId: ASSISTANT_THREAD, rules: [] },
  { id: "assistant-2", name: "Assistant #2", threadId: threadFor("assistant-2"), rules: [] },
  { id: "assistant-3", name: "Assistant #3", threadId: threadFor("assistant-3"), rules: [] },
];

// The run the reader's screenshot named: 64 minutes in, carrying row #401 of Assistant #3's queue.
const LONG = {
  id: "7a9f9a57",
  thread: "wtgui-row-401-investigate-4cd303",
  runId: "run_401_aaaaaaaa",
  title: "Investigate dropped SPAWN lines in row 401",
  status: "running",
  worktreePath: TREE,
  startedAt: iso(-64 * MINUTE),
};

const row = (over = {}) => ({
  id: 401,
  title: LONG.title,
  state: "running",
  thread: LONG.thread,
  threads: [LONG.thread],
  runId: LONG.runId,
  worktree: TREE,
  ...over,
});

async function panel(t, { jobs = [LONG], queues = {}, escalateTo = null, settings = null } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-watchdog-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  await writeFile(path.join(dir, "assistants.json"), JSON.stringify({ version: 1, assistants: THREE }));
  for (const [id, tasks] of Object.entries(queues)) {
    const file = path.join(dir, "assistants", id, "queue.json");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ version: 1, nextId: 900, tasks }));
  }
  // One profile per assistant that has a choice recorded, exactly as the panel reads them: the escalation list and
  // the switch live in the same settings.json.
  for (const id of new Set([...Object.keys(escalateTo || {}), ...Object.keys(settings || {})])) {
    const profile = {};
    if (escalateTo && escalateTo[id]) profile.escalateTo = escalateTo[id];
    if (settings && settings[id]) profile.settings = settings[id];
    const file = path.join(dir, "assistants", id, "settings.json");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(profile));
  }
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: {
      list: () => jobs,
      get: (id) => jobs.find((j) => j.id === id) || null,
      firstOfThread: (thread) => jobs.find((j) => j.thread === thread) || null,
    },
    getProjects: () => [],
    onLog: () => {},
  });
  // The ledger turn is captured, not started: there is no gateway here. The real `wake` below still decides, so
  // the queue's per-assistant grouping is exercised rather than re-implemented.
  const said = [];
  assistant.say = async (text, opts = {}) => {
    said.push({ text, opts });
    return { id: "ledger-turn" };
  };
  const settled = () => {
    clearTimeout(assistant.wakeTimer);
    assistant.wakeTimer = null;
  };
  const ownerOf = (job) => assistant.sentryOwnerOf(job);
  return { assistant, said, settled, ownerOf, dir };
}

test("a long run in Assistant #3's queue is SAID on Assistant #3's page, names assistant-3, and carries one id", async (t) => {
  const { assistant, said, settled, ownerOf } = await panel(t, { queues: { "assistant-3": [row()] } });

  // The sweep, as the tool builds it: the line is labelled from the panel's own resolver.
  const pass = sweepBoard({ jobs: [LONG], store: { jobs: [LONG] }, state: null, now: T0, ownerOf });
  assert.equal(pass.items.length, 1);
  assert.equal(pass.items[0].owner, "assistant-3", "the queue row's directory is the owner");
  assert.match(pass.items[0].line, /^LONG RUN 7a9f9a57 - Investigate dropped SPAWN lines in row 401 has been running 64 min \(owner: assistant-3\)$/);

  const out = await assistant.announceWatchdog(pass.items);
  settled();

  // 1. The block is SAID on the OWNER's page, and its words name the owner. Assistant #1's page gets nothing: a
  // normal alert goes to its owner alone.
  assert.equal(said.length, 1, "one say, on the owner's page");
  assert.equal(said[0].opts.assistantId, "assistant-3", "the say is Assistant #3's turn");
  assert.match(said[0].text, /^Watchdog: LONG RUN 7a9f9a57 - /);
  assert.match(said[0].text, /\(owner: assistant-3\)/);
  assert.ok(said[0].opts.origin.alerts.includes(out.alerts[0].id), "the turn names the same id");

  // 2. The say IS the owner's turn, so the owner is not woken a second time; there is nobody else to wake.
  assert.equal(assistant.pendingWake.length, 0, "the owner's page was said, so it is not woken twice");

  // 3. ONE stored record. Its page is the OWNER's: the alert row is drawn where the assistant that can act on it
  // reads its alerts.
  assert.equal(assistant.alerts.length, 1, "one record, not one per recipient");
  const rows = assistant.state().alerts.filter((a) => a.id === out.alerts[0].id);
  assert.deepEqual(rows.map((a) => a.assistantId), ["assistant-3"], "the alert row is on the owner's page");
  assert.match(rows[0].title, /assistant-3/, "and its words name the owner");
  assert.deepEqual(assistant.alertDeliveries(assistant.alerts[0]), ["assistant-3"], "the owner alone");

  // 4. A second pass keeps the one record and its id: a long run is a live condition, not a new alert each time.
  const again = await assistant.announceWatchdog(pass.items);
  settled();
  assert.deepEqual(again.alerts.map((a) => a.id), out.alerts.map((a) => a.id), "the record is re-used, same id");
  assert.equal(assistant.alerts.length, 1, "still one record");
});

test("Assistant #1's own long run is unchanged: its page gets the alert and nobody else does", async (t) => {
  const { assistant, said, settled, ownerOf } = await panel(t, {
    queues: { "assistant-1": [row({ id: 405, thread: "wtgui-row-405-one-own", runId: "run_405_bbbbbbbb" })] },
  });
  const job = { ...LONG, id: "521eeae2", thread: "wtgui-row-405-one-own", runId: "run_405_bbbbbbbb", title: "one's own long run" };
  const pass = sweepBoard({ jobs: [job], store: { jobs: [job] }, state: null, now: T0, ownerOf });
  assert.match(pass.items[0].line, /\(owner: assistant-1\)$/);

  const out = await assistant.announceWatchdog(pass.items);
  settled();
  assert.equal(said[0].opts.assistantId, "assistant-1", "the run is #1's, so the block is #1's own turn");
  assert.match(said[0].text, /\(owner: assistant-1\)/);
  assert.equal(assistant.pendingWake.length, 0, "the say is Assistant #1's own turn, so it is not woken");
  const rows = assistant.state().alerts.filter((a) => a.id === out.alerts[0].id);
  assert.deepEqual(rows.map((a) => a.assistantId), ["assistant-1"]);
});

test("a run nothing on the board can own says owner unknown, and is not handed to Assistant #1 by name", async (t) => {
  const { assistant, said, settled, ownerOf } = await panel(t, { queues: {} });
  const pass = sweepBoard({ jobs: [LONG], store: { jobs: [LONG] }, state: null, now: T0, ownerOf });
  assert.match(pass.items[0].line, /\(owner unknown\)$/);
  assert.equal(pass.items[0].owner, null);

  const out = await assistant.announceWatchdog(pass.items);
  settled();
  assert.match(said[0].text, /\(owner unknown\)$/);
  assert.doesNotMatch(said[0].text, /assistant-1/, "the text does not claim Assistant #1 owns it");
  assert.equal(assistant.pendingWake.length, 0, "there is nobody to wake");
  const rows = assistant.state().alerts.filter((a) => a.id === out.alerts[0].id);
  assert.deepEqual(rows.map((a) => a.assistantId), ["assistant-1"], "the sentry's page files an unowned alert, and says so in the words");
  assert.equal(assistant.alerts[0].watchdog.ownerUnknown, true);
});

test("the owner's escalateTo list is an EXTRA recipient: two says, and a wake only for the escalation target", async (t) => {
  const { assistant, said, settled, ownerOf } = await panel(t, {
    queues: { "assistant-3": [row()] },
    escalateTo: { "assistant-3": ["assistant-2"] },
  });
  const pass = sweepBoard({ jobs: [LONG], store: { jobs: [LONG] }, state: null, now: T0, ownerOf });
  const out = await assistant.announceWatchdog(pass.items);
  settled();
  // The owner's page and #1's ledger copy both carry the block; the escalation target is woken, never said to.
  assert.deepEqual(said.map((s) => s.opts.assistantId), ["assistant-3", "assistant-1"], "one say per page, owner first");
  assert.ok(said.every((s) => s.text.includes("(owner: assistant-3)")), "both pages get the same block");
  assert.deepEqual(
    said.map((s) => s.opts.origin.alerts),
    [[out.alerts[0].id], [out.alerts[0].id]],
    "both turns carry the same one id",
  );
  assert.deepEqual(assistant.pendingWake.map((w) => w.assistantId), ["assistant-2"], "only the escalation target is woken");
  assert.ok(assistant.pendingWake.every((w) => w.alertId === out.alerts[0].id), "the wake carries the one id");
  const rows = assistant.state().alerts.filter((a) => a.id === out.alerts[0].id);
  assert.deepEqual(rows.map((a) => a.assistantId), ["assistant-3"], "the owner's page holds the one row");
  assert.deepEqual(assistant.alertDeliveries(assistant.alerts[0]), ["assistant-3", "assistant-1", "assistant-2"]);
});

test("two owners in one pass are two says, one per page, each naming its own alert id", async (t) => {
  // Each row gets its own tree: the tree is the queue read's fallback link, and a shared path would let one
  // assistant's row answer for the other's run.
  const two = { ...LONG, id: "9b2c1d3e", thread: "wtgui-row-406-two", runId: "run_406_cccccccc", title: "two's own long run", worktreePath: "/repo/.worktrees/row-406-two" };
  const three = { ...LONG, id: "4d5e6f70", thread: "wtgui-row-407-three", runId: "run_407_dddddddd", title: "three's own long run", worktreePath: "/repo/.worktrees/row-407-three" };
  const { assistant, said, settled, ownerOf } = await panel(t, {
    jobs: [two, three],
    queues: {
      "assistant-2": [row({ id: 406, title: two.title, thread: two.thread, threads: [two.thread], runId: two.runId, worktree: two.worktreePath })],
      "assistant-3": [row({ id: 407, title: three.title, thread: three.thread, threads: [three.thread], runId: three.runId, worktree: three.worktreePath })],
    },
  });
  const pass = sweepBoard({ jobs: [two, three], store: { jobs: [two, three] }, state: null, now: T0, ownerOf });
  assert.equal(pass.items.length, 2);
  assert.deepEqual(pass.items.map((i) => i.owner).sort(), ["assistant-2", "assistant-3"]);

  const out = await assistant.announceWatchdog(pass.items);
  settled();

  // ONE say per PAGE: not one per alert, and not one turn for the whole pass on #1.
  assert.equal(said.length, 2, "two pages, two says");
  assert.deepEqual(said.map((s) => s.opts.assistantId).sort(), ["assistant-2", "assistant-3"]);
  const byPage = new Map(said.map((s) => [s.opts.assistantId, s]));
  assert.match(byPage.get("assistant-2").text, /9b2c1d3e/, "two's page names two's run");
  assert.doesNotMatch(byPage.get("assistant-2").text, /4d5e6f70/, "and not three's");
  assert.match(byPage.get("assistant-3").text, /4d5e6f70/, "three's page names three's run");
  assert.doesNotMatch(byPage.get("assistant-3").text, /9b2c1d3e/, "and not two's");
  const ids = new Map(out.alerts.map((a) => [a.owner, a.id]));
  assert.deepEqual(byPage.get("assistant-2").opts.origin.alerts, [ids.get("assistant-2")], "two's turn names two's id alone");
  assert.deepEqual(byPage.get("assistant-3").opts.origin.alerts, [ids.get("assistant-3")], "three's turn names three's id alone");

  // One record per run, each on its owner's page, two different ids, and no wakes: both owners were said to.
  assert.equal(assistant.alerts.length, 2, "one record per run");
  assert.deepEqual(assistant.state().alerts.map((a) => a.assistantId).sort(), ["assistant-2", "assistant-3"]);
  assert.notEqual(out.alerts[0].id, out.alerts[1].id, "two runs keep two ids");
  assert.equal(assistant.pendingWake.length, 0, "a page that was said is not woken");
});

test("a switched-off owner's alert falls back to Assistant #1's page, and the record still names the owner", async (t) => {
  const { assistant, said, settled, ownerOf } = await panel(t, {
    queues: { "assistant-3": [row()] },
    settings: { "assistant-3": { enabled: false } },
  });
  const pass = sweepBoard({ jobs: [LONG], store: { jobs: [LONG] }, state: null, now: T0, ownerOf });
  assert.equal(pass.items[0].owner, "assistant-3", "the queue row still resolves the owner");
  assert.match(pass.items[0].line, /\(owner: assistant-3\)$/);

  const out = await assistant.announceWatchdog(pass.items);
  settled();

  // The owner's page cannot take a turn, so the block is said on #1's page - the one fallback case that keeps
  // Assistant #1 in the routing.
  assert.equal(said.length, 1);
  assert.equal(said[0].opts.assistantId, PRIMARY_ASSISTANT, "the switched-off page is not said to");
  assert.match(said[0].text, /\(owner: assistant-3\)/, "the words still name the run's owner");
  assert.deepEqual(said[0].opts.origin.alerts, [out.alerts[0].id]);
  // Nobody is woken: the switched-off owner cannot receive, and #1 was said to.
  assert.equal(assistant.pendingWake.length, 0);
  // The RECORD stays the owner's, as it always was: the switch changes where the block is said, not whose run it is.
  const rows = assistant.state().alerts.filter((a) => a.id === out.alerts[0].id);
  assert.deepEqual(rows.map((a) => a.assistantId), ["assistant-3"], "the record belongs to the run's owner");
  assert.deepEqual(assistant.alertDeliveries(assistant.alerts[0]), ["assistant-1"], "the one page that took it");
});

test("the record closes when the run stops running, and the owner's row goes with it", async (t) => {
  const { assistant, settled, ownerOf } = await panel(t, { queues: { "assistant-3": [row()] } });
  const pass = sweepBoard({ jobs: [LONG], store: { jobs: [LONG] }, state: null, now: T0, ownerOf });
  const out = await assistant.announceWatchdog(pass.items);
  settled();
  assert.equal(assistant.alerts.filter((a) => a.id === out.alerts[0].id && a.status === "open").length, 1);

  // The run settles. The next sentry pass sees it is no longer running and closes the one record.
  assistant.evaluate([{ ...LONG, status: "done", endedAt: iso(0) }], T0 + MINUTE);
  assert.equal(assistant.alerts[0].status, "done", "the condition stopped being true");
  assert.equal(assistant.state().alerts.filter((a) => a.id === out.alerts[0].id).length, 0, "no page shows it any more");
});
