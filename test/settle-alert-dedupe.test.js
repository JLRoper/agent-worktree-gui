// ONE SETTLE, ONE ALERT (queue row 1088).
//
// What this file is the contract for: one run ENDING is one card. The panel reports a settle from more than one
// rule - the queue sweep the run's row owes (`fireQueueSweep`), the watch the reader put on the thread
// (`checkWatches`), and the default settle notice (`fireSettleGroup`) - and each of them pushed its own alert for
// the same ending. Measured in the live state file before this fix: "The checker is the broken link ... ended
// normal" was filed at 16:04:12 (the queue sweep) and again at 16:04:15 (two watches on the same thread), and "The
// one red on main ... ended normal" at 16:18:24 and 16:18:25.
//
// The three things this must NOT become, each pinned below:
//   * a TEXT match. Two real runs can end in the same words - same label, same status word, same commits, same
//     branch - and they are still two endings. The second test drives exactly that and both cards survive.
//   * a dropped failure card. Only the settling rules hand `fired` an event, and a failure is filed under a
//     different kind (`exited` files `failed`), so a failure is never folded away. That is the third test.
//   * a change to what WAKES an assistant. The fold decides how many CARDS one ending writes; the wake each rule
//     asked for still goes out, carrying the one card's id.
//
// `observe` is the call the server makes for every job event, and `checkWatches` is the sentry's own pass, so both
// paths are driven the way the panel drives them rather than through a private method.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { PRIMARY_ASSISTANT } from "../lib/assistants.js";
import { writeQueueFor } from "../lib/assistant/queue.js";
import { completionPayload } from "../lib/completion.js";

const wait = (ms = 400) => new Promise((r) => setTimeout(r, ms));
// The tree facts a settled card carries. Built from the temp root rather than written as a drive path: the
// repository refuses a commit that names a folder on the machine that wrote it (tools/absolute-paths.mjs), and
// this file is new, so it does not get to be in that record.
const REPO = path.join(os.tmpdir(), "wtgui-one-settle-repo");
const TREE = (n = 1) => ({
  exists: true,
  path: path.join(REPO, ".worktrees", "one-settle-one-alert-aaa111"),
  branch: "wtgui/one-settle-one-alert-aaa111",
  base: "aa11bb22",
  commits: n,
  subjects: n ? ["c0ffee1 stop the second card"] : [],
  dirty: 0,
  untracked: 0,
  pending: false,
  at: Date.now() - 1_000,
});

async function board(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-settle-alert-"));
  const said = [];
  const rows = [];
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
  // What goes out instead of a real turn: the wake text and the rule it came from.
  assistant.say = async (text, opts = {}) => {
    said.push({ text: String(text), origin: opts.origin || null });
    return { id: `said-${said.length}` };
  };
  assistant.settleRetryMs = 80; // the retry clock is a second in the panel; a test cannot wait one
  t.after(async () => {
    if (assistant.settleTimer) clearTimeout(assistant.settleTimer);
    if (assistant.timer) clearInterval(assistant.timer);
    if (assistant.persistTimer) clearTimeout(assistant.persistTimer);
    if (assistant.wakeTimer) clearTimeout(assistant.wakeTimer);
    // The directory comes last, and with retries: a pending persist recreates a file mid-removal (ENOTEMPTY), which
    // is a teardown race and not a result. The same shape `test/queue-sweep.test.js` uses.
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { assistant, said, rows, dir };
}

// A settled card, shaped the way `jobs.summary` hands it to the observer: the completion payload is built by
// `jobs.finalise` at the settle, from the run's own result and the tree measured after it.
function settled({ id = "job-1", thread = "wtgui-one-settle-aaa111", turn = 1, status = "done", label = null, finalMessage = "Done - the one card is filed.", tree = TREE(), at = Date.now(), outcome = null } = {}) {
  const job = {
    id,
    thread,
    turn,
    status,
    assistant: false,
    label,
    startedAt: new Date(at - 61_000).toISOString(),
    endedAt: new Date(at).toISOString(),
    cwd: REPO,
    worktreePath: tree.path,
    branch: tree.branch,
    finalMessage,
    lines: [],
    tree,
    outcome:
      outcome ||
      (status === "done"
        ? { word: "normal", exitCode: 0, source: "the run's completed result", reason: "" }
        : { word: "failed", exitCode: 1, source: "the run's result event", reason: "exit code 1 (max_turns)" }),
  };
  job.completion = completionPayload(job);
  return job;
}

// One row in this assistant's own queue, carrying the run's thread: that is what makes the settle owe a sweep.
const carrying = (id, title, thread, state = "running") => ({ id, title, thread, state });

// Every card these three rules filed. The settle's own notice is in the list because a settle with no watch
// files it, and the fold has to work whichever of the three arrives first.
const endingCards = (assistant) => assistant.alerts.filter((a) => a.rule === "queuesweep" || a.rule === "watch" || a.rule === "settle");

test("one settle reported by the queue sweep and by two watches is ONE card, naming the run and the kind", async (t) => {
  const { assistant, said, rows, dir } = await board(t);
  const job = settled({ id: "job-one" });
  rows.push(job);
  writeQueueFor(dir, PRIMARY_ASSISTANT, [carrying(1088, "one settle, one alert", job.thread)], 1089);
  // The reader's watches on the same thread: the notice they asked for, twice, which is what the live state file
  // shows (watch 4f4bb3f6 and watch 5ba19cc9 on one run at 16:04:15).
  for (const title of ["the one settle card", "and the landing call"]) {
    const watch = assistant.addWatch({ thread: job.thread, title });
    watch.at = new Date(Date.parse(job.endedAt) - 60_000).toISOString();
  }

  // BOTH PATHS, in the order the panel runs them: the settle's own flush first (it owes the queue a sweep and
  // stays silent because a watch covers the thread), then the sentry's watch pass.
  assistant.observe({ type: "job", job });
  await wait();
  assert.equal(assistant.alerts.filter((a) => a.rule === "queuesweep").length, 1, "the settle's flush filed the sweep's card");
  assistant.checkWatches(rows);
  await wait();

  const cards = endingCards(assistant);
  assert.equal(cards.length, 1, "one settle is one card, however many rules reported it");
  const card = cards[0];
  assert.equal(card.runId, "job-one", "the card names the RUN it is about");
  assert.equal(card.eventKind, "finish", "and the KIND of event");
  assert.deepEqual([card.rule, ...(card.alsoRules || [])].sort(), ["queuesweep", "watch"], "every rule that reported the ending is named on the one card");
  assert.equal(card.status, "open", "and the one card is the open one the reader acts on");

  // The fold ADDS: the sweep's row and the watch's own words are both on the one card, and the run's final message
  // is in the payload the wake carries. A card that dropped the second rule's evidence would be the same defect in
  // a quieter shape.
  assert.match(card.title, /#1088/, "the sweep's row is on the card");
  assert.match(card.detail, /watch: watch finished: the one settle card/, "and the watch's own title is folded in");
  assert.match(card.detail, /sweep the queue/, "beside the sweep's own sentence");
  assert.ok(said.some((s) => /\[queuesweep\]/.test(s.text)), "the sweep's wake still went out");
  assert.ok(said.some((s) => /\[watch\] watch finished: the one settle card/.test(s.text)), "and so did the watch's: the fold is about cards, not about wakes");
  assert.ok(said.some((s) => /the one card is filed\./.test(s.text)), "the run's final message still rides the wake");
});

test("two different runs that end in the same words are two cards", async (t) => {
  const { assistant, said, rows, dir } = await board(t);
  // The SAME label, the same status word and the same tree on both runs: every word the two cards are built from is
  // identical, so only the run id can tell them apart. Text is never the key.
  const first = settled({ id: "job-alpha", thread: "wtgui-alpha-111111", label: "the same words" });
  const second = settled({ id: "job-bravo", thread: "wtgui-bravo-222222", label: "the same words" });
  rows.push(first, second);
  writeQueueFor(
    dir,
    PRIMARY_ASSISTANT,
    [carrying(2101, "the same words", first.thread), carrying(2102, "the same words", second.thread)],
    2103,
  );

  // Two settles, each its own flush, exactly as two runs ending minutes apart arrive.
  assistant.observe({ type: "job", job: first });
  await wait();
  assistant.observe({ type: "job", job: second });
  await wait();

  const cards = endingCards(assistant);
  assert.equal(cards.length, 2, "two runs are two endings, and two cards");
  assert.deepEqual(cards.map((c) => c.runId).sort(), ["job-alpha", "job-bravo"], "each card names its own run");
  assert.deepEqual(cards.map((c) => c.eventKind), ["finish", "finish"], "the same kind, for the same reason");
  assert.equal(cards[0].title, cards[1].title, "the two cards read identically");
  // Every word is the same except the row the sweep named, which is the proof asked for: identical text is not one
  // event. The row number is the only thing masking has to take out.
  assert.equal(
    cards[0].detail.replace(/#\d+/g, "#row"),
    cards[1].detail.replace(/#\d+/g, "#row"),
    "the two sentences are the same once the row number is masked",
  );
  assert.match(cards.find((c) => c.runId === "job-alpha").detail, /#2101/, "each card carries its own row");
  assert.match(cards.find((c) => c.runId === "job-bravo").detail, /#2102/);
  assert.equal(said.filter((s) => /\[settle\]/.test(s.text)).length, 2, "and each ending woke the assistant once");
});

test("a failed run keeps its own card: a watch's finish never folds the failure away", async (t) => {
  const { assistant, rows } = await board(t);
  const job = settled({ id: "job-failed", thread: "wtgui-failed-bbb222", status: "failed", finalMessage: "blocked: the suite went red" });
  rows.push(job);
  assistant.settings.exitedSeconds = 0; // the panel's "wake on the transition itself"
  const watch = assistant.addWatch({ thread: job.thread, title: "the run that went red" });
  watch.at = new Date(Date.parse(job.endedAt) - 60_000).toISOString();

  assistant.observe({ type: "job", job });
  await wait();
  assistant.checkWatches(rows);
  await wait();

  const exited = assistant.alerts.filter((a) => a.rule === "exited");
  const watched = assistant.alerts.filter((a) => a.rule === "watch");
  assert.equal(exited.length, 1, "the EXITED card is filed, with the run's failure");
  assert.equal(watched.length, 1, "and the watch's own notice is filed beside it");
  assert.notEqual(exited[0].id, watched[0].id, "a failure card is a different KIND of event, so it is never folded into a finish");
  assert.equal(endingCards(assistant).length, 1, "and the finish kind still holds exactly one card");
});
