// The queue sweep: the board's guarantee that the QUEUE gets minded, not only the run.
//
// What this file is the contract for, written from row #99's own detail:
//
//   1. ONE NEW RULE — `queuesweep` in RULE_DEFS. It fires on a run that ended `done` AND was linked to a row of
//      that assistant's queue, de-duplicated on the settle's JOB id (a card is re-emitted as its tree is measured,
//      as a title lands and on every reload; one finish is one sweep).
//   2. A FAILED run is not its trigger — the failed half is the `exited` rule's assessment, and the row is judged
//      there or by the failsafe below.
//   3. THE WAKE CARRIES THE FOUR CHECKS — running rows against /api/jobs, queued rows against main, parked rows
//      against their named blocker, then start or report clean — appended whole, never clipped into the hint.
//   4. THE IDLE FAILSAFE — no live run of the assistant for `queueIdleMinutes` (default 30, 0 disables) with an
//      open row on its queue is one sweep, and it never fires while a run is live.
//   5. NEVER A SECOND TURN — a sweep that lands while the assistant is still thinking queues behind that turn and
//      goes out when it ends, rather than opening a run on a live thread.
//
// The settle and the sweep are two rules on one finish, so both go out in ONE turn: the panel coalesces the two
// `wake()` calls 150 ms apart, and the assertion is on the turn as well as on the alerts.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ASSISTANT_THREAD, Assistant, QUEUE_SWEEP_CHECKS, RULE_DEFS } from "../lib/assistant.js";
import { DEFAULTS, SETTINGS_SCOPE, pickSettings } from "../lib/assistant/config.js";
import { queuePathOf, writeQueueFile } from "../lib/assistant/queue.js";
import { completionPayload } from "../lib/completion.js";

const wait = (ms = 400) => new Promise((r) => setTimeout(r, ms));
const MINUTE = 60_000;
const TREE = (n = 1) => ({
  exists: true,
  path: "C:/repo/.worktrees/sweep-the-queue-aaa111",
  branch: "wtgui/sweep-the-queue-aaa111",
  base: "aa11bb22",
  commits: n,
  subjects: n ? ["c0ffee1 wire the sweep"] : [],
  dirty: 0,
  untracked: 0,
  pending: false,
  at: Date.now() - 1_000,
});

// The row a cut writes: `state` running, the thread that carries it, the tree it was cut in.
const ROW = {
  id: 7,
  title: "land the sweep",
  state: "running",
  thread: "wtgui-sweep-the-queue-aaa111",
  threads: ["wtgui-sweep-the-queue-aaa111"],
  worktree: TREE().path,
  files: ["lib/assistant.js"],
};

async function board(t, { rows = [], tasks = [ROW], settings = {} } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-qsweep-"));
  const said = [];
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      assistantFile: path.join(dir, "assistant.json"),
      charterFile: path.join(dir, "assistant-charter.md"),
      defaultCwd: dir,
    },
    jobs: { list: () => rows },
    getProjects: () => [],
    onEvent: () => {},
    onLog: () => {},
  });
  // What goes out instead of a real turn: the wake text and the origin it was sent with.
  assistant.say = async (text, opts = {}) => {
    said.push({ text: String(text), origin: opts.origin || null });
    return { id: `said-${said.length}` };
  };
  assistant.settleRetryMs = 80; // the retry clock is a second in the panel; a test cannot wait one
  Object.assign(assistant.settings, settings);
  // The queue the panel seeds for #1 at boot, with the row this run is carrying.
  writeQueueFile(queuePathOf(dir, "assistant-1"), tasks, null);
  t.after(async () => {
    if (assistant.settleTimer) clearTimeout(assistant.settleTimer);
    if (assistant.timer) clearInterval(assistant.timer);
    if (assistant.persistTimer) clearTimeout(assistant.persistTimer);
    if (assistant.wakeTimer) clearTimeout(assistant.wakeTimer);
    // The directory comes last, and with retries: a pending persist would recreate a file mid-removal (ENOTEMPTY).
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { assistant, said, rows, dir };
}

// A settled card, shaped the way `jobs.summary` hands it to the observer.
function settled({
  id = "job-1",
  thread = ROW.thread,
  turn = 1,
  status = "done",
  assistant = false,
  finalMessage = "Done — the sweep is wired and the suite is green.",
  tree = TREE(),
  at = Date.now(),
} = {}) {
  const job = {
    id,
    thread,
    turn,
    status,
    assistant,
    label: null,
    startedAt: new Date(at - 61_000).toISOString(),
    endedAt: new Date(at).toISOString(),
    cwd: "C:/repo",
    worktreePath: tree.path,
    branch: tree.branch,
    finalMessage,
    lines: [],
    tree,
    outcome:
      status === "done"
        ? { word: "normal", exitCode: 0, source: "the run's completed result", reason: "" }
        : { word: "failed", exitCode: 1, source: "the run's result event", reason: "exit code 1 (max_turns)" },
  };
  job.completion = completionPayload(job);
  return job;
}

// The sweep, wherever its half of the ending is filed. A settle now writes ONE card for the run's ending and the
// sweep's half of it is folded onto that card (`alsoRules`, queue row 1088), so counting `rule === "queuesweep"`
// alone would read a sweep that fired as a sweep that never happened - and counting the two separately is exactly
// the duplicate the fold exists to end.
const sweeps = (assistant) => assistant.alerts.filter((a) => a.rule === "queuesweep" || (a.alsoRules || []).includes("queuesweep"));

test("the rule ships at wake, and its failsafe is a watchdog knob defaulting to 30 minutes", () => {
  assert.equal(RULE_DEFS.queuesweep?.default, "wake", "a settle is the board's news, so the sweep rides it at wake");
  assert.ok(RULE_DEFS.queuesweep?.hint.includes("four checks"), "the row the reader tunes names what the wake is");
  assert.equal(DEFAULTS.queueIdleMinutes, 30, "the failsafe's default is 30 minutes");
  assert.equal(SETTINGS_SCOPE.queueIdleMinutes, "watchdog", "it is drawn beside the other watchdog settings, not per assistant");
  // The bounds `pickSettings` enforces, and 0 surviving as 0 — the one value that means "off" and must not be
  // coerced to a default by an `||` somewhere downstream.
  assert.equal(pickSettings({ queueIdleMinutes: 0 }).queueIdleMinutes, 0, "0 is a value, not an absent knob");
  assert.equal(pickSettings({ queueIdleMinutes: 5000 }).queueIdleMinutes, 1440, "a day is the ceiling");
  assert.equal(pickSettings({ queueIdleMinutes: "soon" }).queueIdleMinutes, 30, "nonsense falls back to the default");
});

test("a successful settle on a queue row fires exactly one sweep, and the wake carries the five checks", async (t) => {
  const { assistant, said } = await board(t);
  assert.equal(QUEUE_SWEEP_CHECKS.split("\n").length, 7, "five numbered checks, the header and the closing line");

  assistant.observe({ type: "job", job: settled() });
  await wait();

  const fired = sweeps(assistant);
  assert.equal(fired.length, 1, "one successful settle on a row is one sweep");
  assert.equal(fired[0].thread, ROW.thread, "the sweep is filed on the thread whose row it is about");
  assert.equal(fired[0].turnId, "job-1", "and on the run's own id");
  assert.ok(
    fired[0].evidence.some((e) => e.label === `#${ROW.id}`),
    "the row it is sweeping is named on the sweep",
  );

  // The settle and the sweep are TWO rules on ONE finish, and the panel's coalescing makes them one turn.
  assert.equal(said.length, 1, "one settle is one wake, even when two rules answer it");
  const text = said[0].text;
  assert.match(text, /\[settle\]/, "the landing judgement leads");
  assert.match(text, /\[queuesweep\]/, "and the queue's half rides with it");
  assert.match(text, /#7 land the sweep/, "the row is named");
  // The five checks, verbatim: an unconstrained "mind the queue" wake is the vibe the row forbids.
  assert.match(text, /Sweep your queue now, in this order:/);
  assert.match(text, /1\. Read the queue first/);
  assert.match(text, /2\. Every RUNNING row: does \/api\/jobs hold a live job for its thread\?/);
  assert.match(text, /3\. Every QUEUED row: is its deliverable already on main\?/);
  // The two repairs this row adds to the sweep: a threadless row is not proven stale by a missing job (that vacuous
  // pass is how #403 and #405 sat STALE while their jobs ran), and a queued row with a live job is linked, not
  // started a second time.
  assert.match(text, /A row with NO thread is not proven stale/, "a threadless row is not proved stale by a missing job");
  assert.match(text, /thread slug matches the row's brief/, "the sweep looks for the run before it requeues the row");
  assert.match(text, /linked to that job, never started a second time/, "a queued row with a live job is linked, not started twice");
  assert.doesNotMatch(QUEUE_SWEEP_CHECKS, /[\u2013\u2014]/, "the checks are ASCII: no em or en dash in a wake the reader copies");
  assert.match(text, /4\. Every PARKED row: is the row it names as its blocker done\?/);
  // The wave rule rides with the four: the driver's own rule, said in the manager's words.
  assert.match(text, /5\. Every WAVE your rows belong to/);
  assert.match(text, /whatever the auto switch says|does not depend on `auto`/);
  assert.match(text, /press to open/);
  assert.match(text, /has no members - file its tasks/);
  assert.match(text, /Then start what can be started, or say plainly that the queue is clean\./);
});

test("a failed run fires no sweep — the failure has its own assessment", async (t) => {
  const { assistant, said } = await board(t);
  assistant.observe({ type: "job", job: settled({ id: "job-f", status: "failed", finalMessage: "blocked: no gateway key" }) });
  await wait();
  assert.equal(sweeps(assistant).length, 0, "a failed run is the `exited` rule's, not the sweep's");
  assert.equal(said.length, 0, "and nothing went out (the EXITED bar has not elapsed)");
});

test("a settle that carried no queue row fires no sweep", async (t) => {
  const { assistant, said } = await board(t, { tasks: [] });
  assistant.observe({ type: "job", job: settled({ id: "job-n", thread: "wtgui-nobody-carries-bbb222", tree: TREE() }) });
  await wait();
  assert.equal(sweeps(assistant).length, 0, "the rule is for a row in THIS assistant's queue, not for every finish");
  assert.equal(said.length, 1, "the settle notice still goes out on its own");
  assert.match(said[0].text, /\[settle\]/);
  assert.doesNotMatch(said[0].text, /Sweep your queue now/, "and it does not carry a checklist for a queue it was not asked about");
});

test("the same settle re-emitted is one sweep — de-duplicated on the job id", async (t) => {
  const { assistant, said } = await board(t);
  const job = settled();
  assistant.observe({ type: "job", job });
  await wait();
  // The re-emits a settled card gets: the tree measurement landing, a title arriving, a reload.
  const again = { ...job, completion: completionPayload({ ...job, tree: TREE(2) }) };
  assistant.observe({ type: "job", job: again });
  assistant.observe({ type: "job", job: again });
  await wait();
  assert.equal(sweeps(assistant).length, 1, "one job id is one sweep");
  assert.equal(said.length, 1, "and one turn");
});

test("the idle failsafe fires on the first pass past N minutes with work open, then not again for N", async (t) => {
  const { assistant, said } = await board(t);
  const start = assistant.bootedAt;

  assert.equal(assistant.checkQueueIdle(start + 29 * MINUTE, []), null, "one minute short of the window is not a sweep");
  const first = assistant.checkQueueIdle(start + 31 * MINUTE, []);
  assert.ok(first && first.rule === "queuesweep", "30 minutes of nothing with a row open is a sweep");
  await wait();
  assert.equal(said.length, 1);
  assert.match(said[0].text, /2\. Every RUNNING row/, "the failsafe's wake carries the same four checks");

  assert.equal(assistant.checkQueueIdle(start + 40 * MINUTE, []), null, "the next pass does not repeat it — the clock restarted");
  const second = assistant.checkQueueIdle(start + 62 * MINUTE, []);
  assert.ok(second, "a second window of silence is a second sweep: the cadence is N minutes, not one per boot");
});

test("the failsafe never fires while a run of that assistant is live", async (t) => {
  const { assistant, rows } = await board(t);
  const start = assistant.bootedAt;
  const live = {
    id: "job-live",
    thread: "wtgui-live-worker-ccc333",
    status: "running",
    startedAt: new Date().toISOString(),
    lines: [{ kind: "text", text: "still working", at: Date.now() - 30_000 }],
  };
  rows.push(live);

  assert.equal(assistant.checkQueueIdle(start + 90 * MINUTE, rows), null, "a live run is the clock, however long it has been up");
  // The run ends: the window starts from the END, not from the boot.
  live.status = "done";
  live.endedAt = new Date().toISOString();
  assert.equal(assistant.checkQueueIdle(start + 91 * MINUTE, rows), null, "the moment it is seen, the window restarts");
  const after = assistant.checkQueueIdle(start + 121 * MINUTE, rows);
  assert.ok(after && after.rule === "queuesweep", "and N minutes after the end, the sweep goes");
});

test("0 disables the timer and leaves the settle trigger", async (t) => {
  const { assistant, said } = await board(t, { settings: { queueIdleMinutes: 0 } });
  const start = assistant.bootedAt;
  assert.equal(assistant.checkQueueIdle(start + 500 * MINUTE, []), null, "0 is off, however long the board is quiet");
  assert.equal(said.length, 0);

  assistant.observe({ type: "job", job: settled({ id: "job-zero" }) });
  await wait();
  assert.equal(sweeps(assistant).length, 1, "the settle half of the rule is its own level, not this clock");
});

test("an idle queue with nothing open is not a wake", async (t) => {
  const { assistant, said } = await board(t, { tasks: [{ ...ROW, state: "done", doneAt: new Date().toISOString() }] });
  const start = assistant.bootedAt;
  assert.equal(assistant.checkQueueIdle(start + 90 * MINUTE, []), null, "a queue that is already correct is not swept");
  assert.equal(said.length, 0);
});

// A MANUAL PARK IS A DECISION, NOT WORK. Nothing about it can become false, so no sweep can ever act on it, and
// counting it as open made the failsafe spend a full turn every queueIdleMinutes to answer that the queue is
// clean. The board this row was written from held three of them (#116, #175, #213) and fired four such turns in
// one day.
test("a queue of only manual parks fires no idle alert, at any interval", async (t) => {
  const parks = [
    { id: 116, title: "parked for the reader", state: "parked", hold: { kind: "manual", value: "" }, reason: "not before the release" },
    { id: 175, title: "parked again", state: "parked", hold: { kind: "manual", value: "" }, reason: "waiting on a human" },
    { id: 213, title: "and once more", state: "parked", hold: { kind: "manual", value: "" }, reason: "later" },
  ];
  const { assistant, said } = await board(t, { tasks: parks });
  assert.equal(assistant.openQueueRows("assistant-1").length, 0, "a manual park is not a row that needs a decision");
  const start = assistant.bootedAt;
  for (const minutes of [1, 29, 31, 60, 240, 1440]) {
    assert.equal(
      assistant.checkQueueIdle(start + minutes * MINUTE, []),
      null,
      `${minutes} min: three manual parks are not a queue with work left`,
    );
  }
  await wait(250);
  assert.equal(said.length, 0, "and no turn was spent saying the queue is clean");
});

test("one queued row still fires the alert, and a manual park beside it is not counted", async (t) => {
  const rows = [
    { id: 42, title: "start the sweep", state: "queued" },
    { id: 116, title: "parked for the reader", state: "parked", hold: { kind: "manual", value: "" } },
  ];
  const { assistant, said } = await board(t, { tasks: rows });
  const alert = assistant.checkQueueIdle(assistant.bootedAt + 31 * MINUTE, []);
  assert.ok(alert && alert.rule === "queuesweep", "a queued row is work left on a quiet board");
  assert.match(alert.title, /1 row still open/, "the park does not make it two");
  assert.match(alert.detail, /its queue holds #42 - open work/, "the row that is work is named");
  assert.doesNotMatch(alert.detail, /its queue holds [^;]*#116/, "and the manual park is not in the open list");
  assert.match(alert.detail, /1 row parked and counted apart, never as open work: #116/, "it is named as parked, which is what it is");
  await wait();
  assert.equal(said.length, 1, "the sweep still goes out");
  assert.match(said[0].text, /2\. Every RUNNING row/, "carrying the same four checks");
});

// The other half of the rule: a park that NAMES a blocker row is a row the sweep can unpark, so it still raises the
// sweep - but it is PARKED, and this notice counts it on its own side of the line and never as open work (row 1832).
test("a parked row that names its blocker still raises the sweep, and is counted apart from the open rows", async (t) => {
  const rows = [
    { id: 60, title: "the blocker", state: "queued" },
    { id: 61, title: "waits on the blocker", state: "parked", hold: { kind: "task", value: "#60" }, reason: "after #60" },
  ];
  const { assistant, said } = await board(t, { tasks: rows });
  const alert = assistant.checkQueueIdle(assistant.bootedAt + 31 * MINUTE, []);
  assert.ok(alert && alert.rule === "queuesweep", "a park with a named blocker is work a sweep can act on");
  assert.match(alert.title, /1 row still open/, "and the park is not one of the open rows");
  assert.match(alert.title, /1 row is parked/, "the park is counted on its own side of the headline");
  assert.match(alert.detail, /its queue holds #60 - open work/, "the open list names only the row that can run");
  assert.match(alert.detail, /1 row parked and counted apart, never as open work: #61/, "the park is named, so the sweep knows which park to test");
  assert.ok(
    alert.evidence.some((e) => e.label === "#61" && /parked/.test(e.value) && /task #60/.test(e.value)),
    "and it reads as parked on its blocker",
  );
  await wait();
  assert.equal(said.length, 1);
  assert.match(said[0].text, /4\. Every PARKED row: is the row it names as its blocker done\?/, "the four checks are unchanged");
});

// ROW 1832, SHAPE ONE: A QUEUE THAT IS PARKED, NOT IDLE. The notice fired "21 rows still open" at a queue holding 19
// or 20 parks with a reason on each, and named #1810 and #1814 after both had read abandoned. Its counts and its id
// list are the digest's read now: open is queued or running, parked is counted apart, and a closed row is in no list.
test("a queue of parks and no queued row says nothing can run, counts the parks apart, and names no closed row", async (t) => {
  const rows = [
    // The two rows the notice used to name hours after they were closed: abandoned is closed, so it is in no list.
    { id: 1810, title: "the abandoned one", state: "abandoned" },
    { id: 1814, title: "the other abandoned one", state: "abandoned", doneAt: new Date().toISOString() },
    { id: 1901, title: "waits on the blocker", state: "parked", hold: { kind: "task", value: "#1900" }, reason: "after #1900" },
    { id: 1902, title: "waits on a thread", state: "parked", hold: { kind: "thread", value: "wtgui-waiting-aaa111" }, reason: "that run has to end" },
    { id: 1903, title: "the reader's own park", state: "parked", hold: { kind: "manual", value: "" }, reason: "not before the release" },
    { id: 1904, title: "a park with a reason and no hold", state: "parked", reason: "later" },
    { id: 1905, title: "a park nobody wrote down", state: "parked" },
  ];
  const { assistant, said } = await board(t, { tasks: rows });
  const alert = assistant.checkQueueIdle(assistant.bootedAt + 31 * MINUTE, []);
  assert.ok(alert && alert.rule === "queuesweep", "a queue a sweep can still unpark is a queue worth a notice");
  assert.equal(alert.title, "nothing has run for 30 min - nothing can run: 5 rows are parked", "the headline says what is true");
  assert.doesNotMatch(alert.title, /still open/, "and never that parked rows are open work");
  assert.match(alert.detail, /nothing is queued and nothing is running/, "the shape is stated before the counts");
  assert.match(alert.detail, /5 rows parked and counted apart, never as open work: #1901, #1902, #1903, #1904, #1905/, "the parks are their own list");
  assert.doesNotMatch(alert.detail, /its queue holds/, "no open list is printed for a queue with nothing open");
  // A CLOSED ROW IS IN NO LIST AT ALL: not the headline, not the detail, not one chip.
  assert.doesNotMatch(JSON.stringify(alert), /#1810|#1814/, "a row that reads abandoned is not named as work");
  assert.ok(!alert.evidence.some((e) => /abandoned|done/.test(String(e.value))), "and no chip reports a closed state");
  assert.ok(alert.evidence.some((e) => e.label === "#1901" && /parked · .* · task #1900/.test(e.value)), "each park carries what releases it");
  assert.ok(alert.evidence.some((e) => e.label === "#1904" && /parked · .* · later/.test(e.value)), "a park the reader explained carries that reason");
  assert.ok(alert.evidence.some((e) => e.label === "#1905" && /no hold and no reason recorded/.test(e.value)), "a park nobody wrote down says so");
  await wait();
  assert.equal(said.length, 1, "the notice still goes out: it is the one alarm that catches a board gone quiet");
  assert.match(said[0].text, /\[queuesweep\] nothing has run for 30 min - nothing can run: 5 rows are parked/, "the wake carries the same sentence");
  assert.doesNotMatch(said[0].text, /#1810|#1814/, "and no closed id rides in the wake text either");
});

// ROW 1832, SHAPE TWO: ONE ROW THAT CAN RUN IS STILL THE ALARM IT ALWAYS WAS. The fix is the count's SOURCE, not the
// alarm, so a queued row with nothing running keeps the line the rule has raised since it existed.
test("one queued row and nothing running still raises the alarm the old line raises", async (t) => {
  const rows = [
    { id: 42, title: "start the sweep", state: "queued" },
    { id: 116, title: "parked for the reader", state: "parked", hold: { kind: "manual", value: "" }, reason: "later" },
    { id: 1810, title: "the abandoned one", state: "abandoned" },
    { id: 1811, title: "the landed one", state: "done", doneAt: new Date().toISOString() },
  ];
  const { assistant, said } = await board(t, { tasks: rows });
  const alert = assistant.checkQueueIdle(assistant.bootedAt + 31 * MINUTE, []);
  assert.ok(alert && alert.rule === "queuesweep", "a queued row is work left on a quiet board");
  assert.equal(alert.title, "nothing has run for 30 min - 1 row still open · 1 row is parked", "the old alarm, word for word");
  assert.doesNotMatch(alert.title, /nothing can run/, "a row that can run is not a parked queue");
  assert.match(alert.detail, /no live run of Assistant #1 for 30 minutes; its queue holds #42 - open work, so sweep it before the board goes any quieter/, "the reason names the row that is work");
  assert.doesNotMatch(alert.detail, /its queue holds [^;]*#116/, "the park is not in the open list");
  assert.doesNotMatch(JSON.stringify(alert), /#1810|#1811/, "and no closed row is named");
  await wait();
  assert.equal(said.length, 1);
  assert.match(said[0].text, /\[queuesweep\] nothing has run for 30 min - 1 row still open/, "the wake still says the alarm's own words");
});

// THE PIN: the two shapes are one read and two headlines, and a refactor that merges them again has to fail here.
test("the parked shape and the open shape cannot merge: one read, two headlines, no closed id in either", async (t) => {
  const parkBoard = await board(t, {
    tasks: [{ id: 1901, title: "waits on the blocker", state: "parked", hold: { kind: "task", value: "#1900" }, reason: "after #1900" }],
  });
  const queuedBoard = await board(t, {
    tasks: [
      { id: 42, title: "start the sweep", state: "queued" },
      { id: 1901, title: "waits on the blocker", state: "parked", hold: { kind: "task", value: "#1900" }, reason: "after #1900" },
    ],
  });
  const parked = parkBoard.assistant.checkQueueIdle(parkBoard.assistant.bootedAt + 31 * MINUTE, []);
  const queued = queuedBoard.assistant.checkQueueIdle(queuedBoard.assistant.bootedAt + 31 * MINUTE, []);
  assert.equal(parked?.title, "nothing has run for 30 min - nothing can run: 1 row is parked", "a park alone is the parked shape");
  assert.equal(queued?.title, "nothing has run for 30 min - 1 row still open · 1 row is parked", "the same park beside a queued row is the open shape");
  // The park is the SAME ROW on both boards: parked on one, parked and counted apart on the other. Never open.
  assert.doesNotMatch(parked.title, /still open/);
  assert.doesNotMatch(queued.title, /nothing can run/);
  assert.match(parked.detail, /1 row parked and counted apart, never as open work: #1901/);
  assert.match(queued.detail, /its queue holds #42 - open work/);
  assert.doesNotMatch(queued.detail, /its queue holds [^;]*#1901/, "the park is not an open row on either shape");
  // Both shapes are the notice's own read: the count on the headline is the number of parked rows the same read named.
  for (const alert of [parked, queued]) {
    const parks = alert.evidence.filter((e) => /^parked ·/.test(String(e.value))).length;
    assert.equal(parks, 1, "the read names exactly the one park");
    assert.doesNotMatch(JSON.stringify(alert), /"done"|abandoned/);
  }
  await wait();
  assert.equal(parkBoard.said.length, 1);
  assert.equal(queuedBoard.said.length, 1);
});

test("a sweep never becomes a second run on a live thread", async (t) => {
  const { assistant, said, rows } = await board(t);
  // The assistant is mid-turn: a run of its own is live on its thread.
  const own = { id: "panel-turn", thread: ASSISTANT_THREAD, status: "running", startedAt: new Date().toISOString(), assistant: true };
  rows.push(own);

  assistant.observe({ type: "job", job: settled({ id: "job-live-thread" }) });
  await wait();
  assert.equal(said.length, 0, "nothing is opened on a thread that already has a run");
  assert.ok(assistant.pendingWake.length >= 1, "the wake waits for the turn to end instead of being dropped");

  own.status = "done";
  own.endedAt = new Date().toISOString();
  await assistant.flushWake();
  assert.equal(said.length, 1, "and it goes out when the turn ends");
  assert.match(said[0].text, /\[queuesweep\]/);
  assert.match(said[0].text, /1\. Read the queue first/);
});

test("it is an event, so the hourly sweep budget cannot drop it", async (t) => {
  const { assistant } = await board(t);
  const limit = assistant.settings.maxWakesPerHour;
  for (let i = 0; i < limit; i += 1) assistant.wakes.push(Date.now());
  const sent = assistant.wake("a sweep nobody may drop", null, "queuesweep");
  assert.equal(sent?.queued, true, "a settle-driven sweep is a single fact with no second chance");
  assert.equal(assistant.wake("a quiet pass", null, "quiet").refused, "budget", "while the sentry's own sweeps stay budgeted");
});
