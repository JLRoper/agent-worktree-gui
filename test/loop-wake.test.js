// The LOOP WAKE: a repeated call wakes the owning assistant, once per run and per tool.
//
// WHAT THIS FILE IS THE CONTRACT FOR. Row #904 measured a worker calling patch twelve times with the same input
// while the board drew the loop and nobody was woken: the `loop` rule shipped at `alert`, and its subject was
// the CALL, so a run could raise a fresh alert for every input it touched and still reach no assistant. A
// loop is a live condition that spends the worker's whole budget, and the owner has to hear about it while the
// run is still going.
//
// The five cases are the row's own:
//
//   1. a recorded loop produces exactly ONE wake, naming the tool, the count, the argument, and whether anything
//      was written or committed since the loop began, on the OWNING assistant;
//   2. a second loop on a different tool in the same run wakes again;
//   3. the same tool looping twice inside the window does not;
//   4. a loop on a run that ended before the wake is dropped;
//   5. the existing quiet and long-run wakes are unchanged.
//
// The assistant is driven directly (`evaluate` + `flushWake`) with `say` captured: this file is about the
// decision and the words, not about the gateway turn the wake would eventually start.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { PRIMARY_ASSISTANT, threadFor } from "../lib/assistants.js";
import { sweepBoard } from "../lib/panel-watch.js";

const T0 = Date.parse("2026-12-03T10:42:00.000Z");
const MINUTE = 60_000;
const iso = (ms = 0) => new Date(T0 + ms).toISOString();
const TREE = "/repo/.worktrees/row-904-loop";

const THREE = [
  { id: "assistant-1", name: "Assistant #1", threadId: ASSISTANT_THREAD, rules: [] },
  { id: "assistant-2", name: "Assistant #2", threadId: threadFor("assistant-2"), rules: [] },
  { id: "assistant-3", name: "Assistant #3", threadId: threadFor("assistant-3"), rules: [] },
];

async function board(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-loop-wake-"));
  const rows = [];
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  await writeFile(path.join(dir, "assistants.json"), JSON.stringify({ version: 1, assistants: THREE }));
  await mkdir(path.join(dir, "assistants", "assistant-3"), { recursive: true });
  await writeFile(path.join(dir, "assistants", "assistant-3", "settings.json"), JSON.stringify({ version: 1, settings: { enabled: true }, rules: {} }));
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      assistantFile,
      charterFile: path.join(dir, "assistant-charter.md"),
      defaultCwd: dir,
      assistant: {},
    },
    jobs: { list: () => rows },
    getProjects: () => [],
    onEvent: () => {},
    onLog: () => {},
  });
  // What goes out instead of a real turn: the text, and the assistant the ladder routed it to.
  const said = [];
  assistant.say = async (text, opts = {}) => {
    said.push({ text: String(text), opts });
    return { id: `said-${said.length}` };
  };
  t.after(async () => {
    if (assistant.wakeTimer) clearTimeout(assistant.wakeTimer);
    if (assistant.timer) clearInterval(assistant.timer);
    // Windows can hold a handle for a moment after the store's last write; a plain rm then answers ENOTEMPTY and
    // turns a green file red. The retry is the teardown's, and it changes nothing the tests assert.
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  return { assistant, said, rows };
}

const call = (tool, input, at, glyph = "🔧") => ({ kind: "tool", text: `${glyph} ${tool} · ${input}`, at });

function loopingJob({ id = "job-loop", tool = "patch", input = "public/assistant.js", calls = 12, from = -30_000, at = T0 } = {}) {
  const lines = Array.from({ length: calls }, (_, i) => call(tool, input, at + from + i * 1_000));
  return {
    id,
    thread: "wtgui-row-904-loop-4e3c3d",
    runId: "run_904_aaaaaaaa",
    assistantId: "assistant-3",
    title: "A worker looping on one tool call",
    status: "running",
    startedAt: iso(-20 * MINUTE),
    worktreePath: TREE,
    // The tree read a loop notice rests on (queue row 1184): the newest write under the run's tree, taken after
    // the last call in the console and inside LOOP_TREE_TRUST_MS of the pass. Quiet, because this fixture's loop
    // is the shape that must still wake: twelve identical patches with nothing written.
    treeWrite: {
      tree: TREE,
      path: `${TREE}/public/assistant.js`,
      mtimeMs: T0 - 20 * MINUTE,
      checkedAt: iso(-5_000),
      checkedAtMs: T0 - 5_000,
    },
    lines,
  };
}

const loopAlerts = (assistant) => assistant.alerts.filter((a) => a.rule === "loop");

test("a recorded loop wakes once, on the owning assistant, naming the tool, the count and the argument", async (t) => {
  const { assistant, said, rows } = await board(t);
  // The extra assistant stores no rules of its own, so this is the shipped default, which is the defect the row
  // measured: under `alert` this test produced no wake at all.
  assert.equal(assistant.settingsFor("assistant-3").rules.loop, "wake", "the loop rule ships at wake");

  const job = loopingJob();
  rows.push(job);
  assistant.evaluate(rows, T0);
  await assistant.flushWake();

  assert.equal(said.length, 1, "one loop is one wake");
  assert.equal(said[0].opts.assistantId, "assistant-3", "the wake goes to the run's owner, not to Assistant #1");
  assert.match(said[0].text, /patch called 12× with the same input/, "the wake names the tool and the count");
  assert.match(said[0].text, /public\/assistant\.js/, "and the repeating argument");
  assert.match(said[0].text, /12 repeats/, "the count again, in the detail line");
  assert.match(
    said[0].text,
    /nothing written or committed since the loop began/,
    "the loop's own patch calls are not progress past the loop, so there is nothing to report",
  );

  assert.equal(loopAlerts(assistant).length, 1, "one stored alert");
  const evidence = loopAlerts(assistant)[0].evidence;
  assert.deepEqual(
    evidence.map((e) => e.label),
    ["tool", "repeats", "argument", "tree", "since the loop began"],
    "the alert carries the facts the card draws, including which read answered for the tree",
  );
  assert.match(
    evidence.find((e) => e.label === "tree").value,
    /the run's tree is quiet/,
    "and the tree row says the read was quiet, not that nothing was read",
  );
});

test("a second loop on a different tool in the same run wakes again", async (t) => {
  const { assistant, said, rows } = await board(t);
  const job = loopingJob();
  rows.push(job);
  assistant.evaluate(rows, T0);
  await assistant.flushWake();
  assert.equal(said.length, 1, "the patch loop is the first wake");

  // The run moves on to a second call without stopping: terminal, four times, same input.
  for (let i = 0; i < 4; i += 1) job.lines.push(call("terminal", "npm run test:module lib/assistant.js", T0 + (i + 1) * 1_000, "💻"));
  assistant.evaluate(rows, T0 + 5_000);
  await assistant.flushWake();

  assert.equal(said.length, 2, "the second tool is a different subject, so it wakes");
  assert.match(said[1].text, /terminal called 4× with the same input/, "and the second wake names the second tool");
  assert.equal(loopAlerts(assistant).length, 2, "two tools, two alerts");
});

test("the same tool looping twice inside the window does not wake twice", async (t) => {
  const { assistant, said, rows } = await board(t);
  const job = loopingJob();
  rows.push(job);
  assistant.evaluate(rows, T0);
  await assistant.flushWake();
  assert.equal(said.length, 1, "the first loop wakes");

  // Three more patches, same input, inside the rearm window: the count moves and the subject does not. The
  // tree read is refreshed first, or the stamp would be refused for the write those patches show after it and
  // the pass would defer - which would prove nothing about the dedupe this test is for.
  for (let i = 0; i < 3; i += 1) job.lines.push(call("patch", "public/assistant.js", T0 + (i + 1) * 1_000));
  job.treeWrite = { ...job.treeWrite, checkedAt: iso(4_500), checkedAtMs: T0 + 4_500 };
  assistant.evaluate(rows, T0 + 5_000);
  await assistant.flushWake();

  assert.equal(said.length, 1, "the same run and tool inside the window is one wake");
  assert.equal(loopAlerts(assistant).length, 1, "and one alert");
  assert.match(said[0].text, /12 repeats/, "the wake keeps the count it fired with");
});

test("a loop on a run that ended before the wake is dropped", async (t) => {
  const { assistant, said, rows } = await board(t);
  // The race the guard is for: the board snapshot still reads `running`, but the run settled before the sweep.
  rows.push({ ...loopingJob({ id: "job-ended", at: T0 - 12_000 }), endedAt: iso(-1_000) });
  assistant.evaluate(rows, T0);
  await assistant.flushWake();

  assert.equal(said.length, 0, "a settled run is not woken about a loop that is over");
  assert.equal(loopAlerts(assistant).length, 0, "and no alert is stored");
});

test("the existing quiet and long-run wakes are unchanged", async (t) => {
  const { assistant, said, rows } = await board(t);
  assistant.settings.rules.quiet = "wake";
  assistant.settings.quietSeconds = 60;
  rows.push({
    id: "job-quiet",
    thread: "wtgui-quiet-loop-111111",
    runId: "run_quiet_904",
    status: "running",
    startedAt: iso(-20 * MINUTE),
    worktreePath: TREE,
    lines: [{ kind: "text", text: "still working", at: T0 - 10 * MINUTE }],
  });
  assistant.evaluate(rows, T0);
  await assistant.flushWake();
  assert.equal(said.length, 1, "the quiet rule still wakes at `wake`");
  assert.match(said[0].text, /no new output for 10m/, "with its own words");

  // The long-run line is the watchdog sweep's: a run still marked running past the window is still news.
  const long = {
    id: "job-long",
    thread: "wtgui-long-loop-222222",
    runId: "run_long_904",
    title: "A long landing",
    status: "running",
    startedAt: iso(-64 * MINUTE),
    worktreePath: TREE,
    lines: [],
  };
  const pass = sweepBoard({ jobs: [long], store: { jobs: [long] }, state: null, now: T0, ownerOf: () => "assistant-3" });
  assert.equal(pass.items.length, 1, "the long run is still reported");
  assert.equal(pass.items[0].kind, "longrun", "under its own kind");
  assert.match(pass.items[0].line, /^LONG RUN job-long - A long landing has been running 64 min \(owner: assistant-3\)$/);
  assert.ok(!pass.items.some((item) => item.kind === "loop"), "the watchdog sweep never invents a loop item");
  assert.equal(PRIMARY_ASSISTANT, "assistant-1", "the sentry's own page is still #1");
});
