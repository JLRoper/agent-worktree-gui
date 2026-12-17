// A TO line aimed at an assistant's own thread starts that assistant's turn, and a TO to a worker thread is
// unchanged.
//
// The defect this file is the contract for, measured on 2026-12-17 at 07:15Z (queue row 1161): assistant-2 wrote a
// TO line to panel-assistant-3 carrying a real message. Nothing started, and only the next board tail said "no job
// or draft exists on panel-assistant-3 from this turn". The same text through POST /api/assistant/say
// { assistantId, text } started job c5ec000a on panel-assistant-3 at once.
//
// The cause is in the TO door itself: it sent every line through `answerThread`, which resolves a reply TREE, and an
// assistant's cwd is not a tree of its own, so the delivery was refused after the cut with nothing on the thread to
// point at. An assistant thread is now delivered through `say`, the same door the say route takes, so the turn starts
// with that assistant's preamble, board digest and scratchpad.
//
// What is pinned:
//   · a TO to panel-assistant-N starts a job on that thread whose assistantId is N and whose prompt carries the text;
//   · a TO to a worker thread still starts its reply unchanged (`reply: true`, the thread's own tree, no assistantId);
//   · every turn a TO delivers records the SEAT that sent it (`origin.kind` "assistant-to"), on either door, so
//     the head can draw "assistant #2" from the store (queue row 1171 - see test/turn-source-chip.test.js);
//   · a turn the reader starts keeps the reply's own origin, so its header is unchanged;
//   · a TO to an assistant thread that is already turning is refused by name and starts nothing;
//   · the delivery does not depend on autonomy, because a draft's Send button posts through `answerThread`;
//   · the briefing's TO grammar names POST /api/assistant/say for another assistant's own thread.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { actionGrammar } from "../lib/assistant/actions.js";
import { isLiveJobStatus } from "../lib/jobs.js";

const run = promisify(execFile);
const wait = (ms = 160) => new Promise((r) => setTimeout(r, ms));
const WORKER = "wtgui-worker-to-door-4a1c2e";
const THIRD = "panel-assistant-3";
const ASSISTANTS = [
  { id: "assistant-1", name: "Assistant #1", threadId: ASSISTANT_THREAD, rules: [] },
  { id: "assistant-2", name: "Assistant #2", threadId: "panel-assistant-2", rules: [] },
  { id: "assistant-3", name: "Assistant #3", threadId: THIRD, rules: [] },
];

// A job store with the one property these tests need: `create` records what the door asked for. `busyFor` is the real
// store's rule, read off the same rows, so the worker door is judged by the shipped guard and not a stub answer.
function store() {
  const rows = [];
  const created = [];
  let seq = 0;
  const firstOfThread = (thread) => rows.find((r) => r.thread === thread) || null;
  const busyFor = (thread) => {
    const live = rows.filter((r) => isLiveJobStatus(r.status));
    const onThread = live.filter((r) => r.thread === thread);
    if (onThread.length) return { held: true, where: "thread", thread, by: onThread };
    const first = firstOfThread(thread);
    const tree = first ? first.cwd || null : null;
    if (!tree) return { held: false, where: null, thread, by: [] };
    const inTree = live.filter((r) => r.thread !== thread && r.cwd === tree);
    if (inTree.length) return { held: true, where: "tree", thread, tree, by: inTree };
    return { held: false, where: null, thread, tree, by: [] };
  };
  return {
    rows,
    created,
    list: () => rows,
    get: (id) => rows.find((r) => r.id === id) || null,
    firstOfThread,
    busyFor,
    modelFor: () => null,
    async create(body = {}) {
      await wait(8);
      seq += 1;
      const row = {
        id: `job-${seq}`,
        thread: body.thread,
        status: "starting",
        cwd: body.cwd || null,
        prompt: String(body.prompt || ""),
        reply: body.reply === true,
        assistantId: body.assistantId ?? null,
        resumeDir: body.resumeDir || null,
        origin: body.origin ?? null,
      };
      rows.push(row);
      created.push(row);
      return row;
    },
  };
}

async function panel(t, { rows = null, autonomy = "auto" } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-to-door-"));
  // A real git tree: the worker door resolves the thread's tree through own-tree.js, which asks git.
  await run("git", ["init", "-q", dir]);
  await run("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "root"]);
  const jobs = store();
  if (rows) jobs.rows.push(...rows);
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  await writeFile(path.join(dir, "assistants.json"), JSON.stringify({ version: 1, assistants: ASSISTANTS }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, defaultCwd: dir },
    jobs,
    getProjects: () => [],
    getRows: () => [],
    onEvent: () => {},
    onLog: () => {},
  });
  assistant.setSettings({ autonomy });
  t.after(async () => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { assistant, dir, jobs };
}

const turn = (id, text) => ({
  id,
  thread: ASSISTANT_THREAD,
  assistantId: "assistant-1",
  turn: 1,
  status: "done",
  startedAt: new Date(Date.now() - 300_000).toISOString(),
  endedAt: new Date().toISOString(),
  lines: [{ kind: "text", text, at: Date.now() - 120_000 }],
});

const kinds = (assistant, kind) => assistant.journal.filter((j) => j.kind === kind);

test("a TO to an assistant's own thread starts that assistant's turn", async (t) => {
  const { assistant, jobs } = await panel(t);
  const words = "pick up row 1161's test pass, the door fix is on your thread now";
  await assistant.harvest(turn("turn-third", `Working through the door.\nTO ${THIRD}: ${words}`));
  await wait();

  assert.equal(jobs.created.length, 1, `the TO started one run (journal: ${JSON.stringify(assistant.journal.slice(-6))})`);
  const job = jobs.created[0];
  assert.equal(job.thread, THIRD, "on the assistant's own thread");
  assert.equal(job.assistantId, "assistant-3", "as that assistant, not the sender");
  assert.match(job.prompt, new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "and its prompt carries the text");
  assert.equal(job.reply, false, "the first turn on that thread resumes nothing");
  // THE SEAT THAT SENT IT (row 1171): the turn records who delivered it, so the head draws a chip instead of
  // spending its one line on the sender's prose. The body is untouched - it is the sender's own words.
  assert.equal(job.origin?.kind, "assistant-to", "the delivered turn records the seat that sent it");
  assert.equal(job.origin?.from, "assistant-1", "the assistant whose turn wrote the line");
  assert.equal(job.origin?.name, "Assistant #1");
  assert.equal(job.origin?.thread, ASSISTANT_THREAD, "and the thread it was written on");
  assert.equal(job.prompt, words, "the message is the prompt, word for word");
  assert.equal(kinds(assistant, "sent").length, 1, "the panel said the turn started");
  assert.equal(kinds(assistant, "send-failed").length, 0, "and nothing failed");
});

test("a TO to an assistant's own thread is delivered at draft autonomy too", async (t) => {
  const { assistant, jobs } = await panel(t, { autonomy: "draft" });
  await assistant.harvest(turn("turn-draft", `TO ${THIRD}: the row is yours, start it`));
  await wait();

  // A draft's Send button posts through `answerThread`, the door that cannot carry a preamble, so drafting here
  // would be a loaded gun rather than a safe pause.
  assert.equal(jobs.created.length, 1, "the assignment was delivered, not drafted");
  assert.equal(jobs.created[0].assistantId, "assistant-3");
  assert.equal(assistant.alerts.length, 0, "no draft card was raised");
});

test("a TO to an assistant thread that is already turning is refused by name", async (t) => {
  const { assistant, dir, jobs } = await panel(t);
  jobs.rows.push({ id: "job-live", thread: THIRD, status: "running", cwd: dir });
  await assistant.harvest(turn("turn-live-third", `TO ${THIRD}: are you there?`));
  await wait();

  assert.equal(jobs.created.length, 0, "nothing was sent into a live turn");
  const skipped = kinds(assistant, "to-skipped");
  assert.equal(skipped.length, 1, "the refusal was said by name");
  assert.equal(skipped[0].thread, THIRD);
  assert.match(skipped[0].text, new RegExp(THIRD));
});

test("a TO to a worker thread still starts its reply unchanged", async (t) => {
  const { assistant, dir, jobs } = await panel(t);
  jobs.rows.push({ id: "job-seed", thread: WORKER, status: "done", cwd: dir });
  await assistant.harvest(turn("turn-worker", `TO ${WORKER}: carry on with the tests and land them`));
  await wait();

  assert.equal(jobs.created.length, 1);
  const job = jobs.created[0];
  assert.equal(job.thread, WORKER, "the worker's own thread");
  assert.equal(job.reply, true, "a reply, as before");
  assert.equal(job.assistantId, null, "a worker turn is not stamped as an assistant's own");
  assert.equal(job.resumeDir, dir, "and it resumes in the thread's tree");
  assert.equal(job.origin?.kind, "assistant-to", "a TO-delivered worker turn names its sender too");
  assert.equal(job.origin?.from, "assistant-1");
  assert.equal(kinds(assistant, "sent").length, 1);
});

test("the TO grammar names POST /api/assistant/say for another assistant's own thread", () => {
  const grammar = actionGrammar({ spawn: "auto" }).join("\n");
  assert.match(grammar, /^TO <thread>: <the reply text to that worker>$/m);
  assert.match(grammar, /POST \/api\/assistant\/say/, "the route the model is told to use");
  assert.match(grammar, /TO is for worker threads/, "and that TO stays the worker shape");
  // The Director is offered MESSAGE instead of TO, so its grammar is unchanged by this sentence.
  assert.doesNotMatch(actionGrammar({ spawn: "auto" }, { director: true }).join("\n"), /POST \/api\/assistant\/say/);
});

test("a turn the reader starts keeps the reply's own origin, so its header is unchanged", async (t) => {
  const { assistant, dir, jobs } = await panel(t);
  jobs.rows.push({ id: "job-seed-reader", thread: WORKER, status: "done", cwd: dir });
  const job = await assistant.answerThread(WORKER, "carry on with the tests and land them", { source: "reader" });
  assert.equal(job.origin?.kind, "assistant-reply", "the reader's reply is the reply shape, as before");
  assert.equal(job.origin?.by, "reader", "and the head leaves a reader turn bare");
});
