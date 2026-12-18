// ROWS ARE STILL FILED WITH NO WAVE OR INITIATIVE (queue row 1243). The reader's decision was suggest-and-show over
// any rule: "heavily encourage it ... but not strictly force it". This file pins the three parts he chose, one test
// per part, plus the edges that make each part honest:
//
//   1. SUGGEST AT FILE TIME. Filing a row with no wave answers with the candidate waves and initiatives for its
//      project, best match first, and the row is NOT moved: the file still holds the `waveId` the caller sent (null).
//      A row whose subject matches nothing answers with a sentence that says so, and files unchanged.
//   2. SHOW THE GAP ON EVERY CARD. A row with no wave draws the "no wave" chip, and it is a link (a button carrying
//      the press that opens the offer), never a scold; a row that carries a wave draws no chip and adds nothing to
//      the digest's count.
//   3. COUNT IT IN EVERY DIGEST. The queue digest every assistant reads carries one line counting the OPEN rows with
//      no wave, naming them, with the one-press attach in it. The line is absent when there is nothing to count.
//
// Nothing here blocks anything: the add door's answer is the proof - `ok: true`, a row in its queue, and an offer
// beside it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writeFile } from "node:fs/promises";

import { Assistant } from "../lib/assistant.js";
import { readQueueFile } from "../lib/assistant/queue.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { projectNameOfPath, projectOfTask, suggestWaves, titleWords } from "../lib/wave-suggest.js";
import { queueCardsSource, sliceRegions } from "../tools/panel-testkit.mjs";

const INIT = "init_queue_cards";
const WAVE = "wave-ship-the-no-wave-chip";
const OTHER_INIT = "init_ledger";

// ---- the two stores the ranking reads, as the panel hands them in -------------------------------------------
//
// THE FIXTURE TREES ARE POSIX-SHAPED ON PURPOSE. A tree path's drive letter is not what lib/wave-suggest.js reads
// (it normalises both separators and takes the directory before `/.worktrees/`), and the pre-push gate refuses a
// drive-letter path added to any tracked file: the shape below is the same fact without a machine's folder in it.
//
// The wave store answers the two reads lib/wave-suggest.js makes: one initiative's waves in position order, and one
// wave by id (the queue's edit door derives the initiative from it). The initiatives store answers the active list,
// the trees of one initiative, and the tree -> initiatives read the queue adds the chip from.
const waveRecord = (over = {}) => ({
  id: WAVE,
  initiativeId: INIT,
  position: 1,
  title: "Ship the no wave chip",
  entryGate: null,
  exitGate: null,
  template: null,
  auto: false,
  at: new Date().toISOString(),
  by: "reader",
  history: [],
  ...over,
});

const wavesStore = (records = [waveRecord()]) => ({
  waveById: (id) => records.find((w) => w.id === String(id ?? "").trim()) || null,
  wavesFor: (initiativeId) => records.filter((w) => w.initiativeId === String(initiativeId ?? "")),
});

const initiativesStore = ({
  list = [
    { id: INIT, title: "The queue card", order: 1 },
    { id: OTHER_INIT, title: "The ledger export", order: 2 },
  ],
  trees = [
    { path: "/projects/demo/.worktrees/queue-chip", initiatives: [INIT] },
    { path: "/projects/ledger/.worktrees/export", initiatives: [OTHER_INIT] },
  ],
} = {}) => ({
  statusOf: () => ({ file: "initiatives.json", found: true, readable: true, error: null, at: null }),
  initiativeList: () => list,
  initiativeById: (id) => list.find((i) => i.id === String(id ?? "")) || null,
  treesFor: (id) => trees.filter((t) => t.initiatives.includes(String(id ?? ""))),
  forTree: (key) => {
    const at = trees.find((t) => t.path.toLowerCase() === String(key ?? "").toLowerCase());
    if (!at) return [];
    return at.initiatives
      .map((id) => list.find((i) => i.id === id))
      .filter(Boolean)
      .map((rec) => ({ id: rec.id, title: rec.title, position: Number(rec.order) || 1 }));
  },
});

async function panel(t, { waves = wavesStore(), initiatives = initiativesStore() } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-wave-suggest-"));
  t.after(async () => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
    await rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    initiatives,
    waves,
    onLog: () => {},
  });
  const queueFile = () => assistant.queuePathOf(assistant.assistantRecord("assistant-1"));
  return { assistant, dir, queueFile };
}

// ---- the page's own card renderer, sliced and driven the way test/assistant-queue-ui.test.js drives it ---------
const cards = queueCardsSource();
const region = sliceRegions(cards, "the queue sub-tab");
const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const cardApi = () =>
  new Function(
    "esc",
    "assistantIds",
    "sessionById",
    "assistantThreadName",
    `${region}
return { taskCardHtml, queueNoWaveChip, queueWaveSuggestHtml };`,
  )(esc, () => ["assistant-1", "assistant-2"], (id) => ({ id, name: `Assistant ${id}` }), (t) => t);

// THE CHIP IS FOUND BY ITS CLASS AND ITS WORDS, never by the absence of a substring somewhere else on the card.
const chipOf = (html) => /class="as-task-init as-task-nowave[^"]*"[^>]*>no wave</.exec(html)?.[0] || "";

// ---- 1. suggest at file time --------------------------------------------------------------------------------

test("a row filed with no wave is offered the candidates for its project, and the row is not moved", async (t) => {
  const { assistant, queueFile } = await panel(t);
  const filed = assistant.queueMutate("assistant-1", "add", {
    title: "chip the no wave rows on the card",
    project: "demo",
    files: "public/board/queue-detail.js",
  });
  assert.equal(filed.ok, true, "a filing is never blocked by the offer");
  assert.equal(filed.task.waveId, null, "the row is filed with no wave, exactly as it was sent");
  assert.ok(filed.suggest, "the add door's answer carries the offer");
  // BEST MATCH FIRST: the wave in this row's project whose title shares "wave" and "chip".
  assert.equal(filed.suggest.waves.length, 1);
  assert.equal(filed.suggest.waves[0].waveId, WAVE);
  assert.match(filed.suggest.waves[0].why, /same project \(demo\)/);
  assert.match(filed.suggest.waves[0].why, /title words: .*wave/);
  // AND IT IS NOT APPLIED BY ITSELF: the file on disk is the record, and it says no wave.
  const onDisk = readQueueFile(queueFile()).tasks.find((r) => Number(r.id) === Number(filed.task.id));
  assert.equal(onDisk.waveId, null, "a suggestion writes nothing: the queue file still holds no wave");
  assert.equal(filed.suggest.initiatives[0].id, INIT, "the initiative behind the best wave is offered too");
  // The card the queue draws for that row carries the chip, and the chip is the press that opens the offer.
  const html = cardApi().taskCardHtml(assistant.queueView("assistant-1").tasks[0], "full", { own: "assistant-1" });
  assert.ok(chipOf(html), "the card carries the no wave chip");
  assert.match(chipOf(html), /data-as-qwave-open/, "the chip is a link to attach, not a label");
  // The offer block draws one press per candidate, carrying the wave id the edit door is posted with.
  const block = cardApi().queueWaveSuggestHtml("assistant-1", {
    taskId: filed.task.id,
    title: filed.task.title,
    suggest: filed.suggest,
  });
  assert.match(block, new RegExp(`data-as-qwave-id="${WAVE}"`));
  assert.match(block, /data-as-qact="wave"/);
  assert.match(block, /W1 Ship the no wave chip/, "the block names the wave the way the lane does: its position and title");
});

test("a row that matches no wave says so plainly and files unchanged", async (t) => {
  const { assistant, queueFile } = await panel(t);
  const filed = assistant.queueMutate("assistant-1", "add", {
    title: "reconcile the ledger totals",
    project: "ledger",
    files: "tools/ledger.mjs",
  });
  assert.equal(filed.ok, true);
  assert.equal(filed.task.waveId, null);
  assert.deepEqual(filed.suggest.waves, [], "another project's wave is not a candidate for this row");
  assert.match(filed.suggest.said, /no open wave matches this row in ledger/);
  assert.match(filed.suggest.said, /The ledger export holds ledger but has no open wave/);
  assert.match(filed.suggest.said, /the row files exactly as it is/);
  // The initiative that holds the project with no open wave is still offered, at the bottom: it is where a wave for
  // this work would be authored, and it is never a wave and never created by this read.
  assert.equal(filed.suggest.initiatives[0].id, OTHER_INIT);
  assert.equal(filed.suggest.initiatives[0].waves, 0);
  assert.equal(readQueueFile(queueFile()).tasks.length, 1, "the row is in the queue, offered nothing");
});

test("a wave whose members are all done is not offered, and recency only breaks ties", () => {
  const older = waveRecord({ id: "wave-older", position: 2, title: "Ship the no wave chip", at: "2025-01-01T00:00:00.000Z" });
  const newer = waveRecord({ id: "wave-newer", position: 1, title: "Ship the no wave chip" });
  const closed = waveRecord({ id: "wave-closed", position: 3, title: "Ship the no wave chip" });
  const ranked = suggestWaves({
    task: { id: 7, title: "chip the no wave rows", project: "demo", files: [] },
    waves: wavesStore([older, newer, closed]),
    initiatives: initiativesStore(),
    tasks: [{ id: 90, title: "old member", state: "done", waveId: "wave-closed" }],
  });
  assert.deepEqual(
    ranked.waves.map((w) => w.waveId),
    ["wave-newer", "wave-older"],
    "the newer of two equal matches leads, and the closed wave is not a candidate",
  );
});

test("the ranking reads the row's own project, files and title, and a known other project is a no", () => {
  assert.equal(projectNameOfPath("/projects/demo/.worktrees/queue-chip"), "demo");
  assert.equal(projectNameOfPath("/projects/demo"), "demo");
  assert.equal(projectOfTask({ project: "demo" }), "demo");
  assert.equal(projectOfTask({ worktree: "/projects/demo/.worktrees/t" }), "demo");
  assert.deepEqual(titleWords("Chip the NO wave rows, on the card"), ["chip", "wave", "rows", "card"]);
  const ranked = suggestWaves({
    task: { id: 1, title: "anything at all", project: "elsewhere" },
    waves: wavesStore([waveRecord()]),
    initiatives: initiativesStore(),
    tasks: [],
  });
  assert.equal(ranked.waves.length, 0, "the wave's project is known and it is not this row's");
  assert.match(ranked.said, /no open wave matches this row/);
});

// ---- 2 and 3. the chip, and the digest line ----------------------------------------------------------------

test("a row filed with a wave carries no chip and adds nothing to the digest's count", async (t) => {
  const { assistant } = await panel(t);
  const withWave = assistant.queueMutate("assistant-1", "add", {
    title: "ship the no wave chip",
    project: "demo",
    waveId: WAVE,
  });
  assert.equal(withWave.task.waveId, WAVE);
  assert.equal(withWave.suggest, undefined, "a row filed WITH a wave is offered nothing: there is no gap to show");
  const views = () => assistant.queueView("assistant-1");
  const cardOf = (id) => cardApi().taskCardHtml(views().tasks.find((r) => Number(r.id) === Number(id)), "full", { own: "assistant-1" });
  assert.equal(chipOf(cardOf(withWave.task.id)), "", "a row with a wave draws no no wave chip");
  let digest = views().digest.join("\n");
  assert.doesNotMatch(digest, /carries? no wave/, "a queue whose only open row has a wave counts none");

  // Now a second row with no wave: the count is exactly one, and it names that row only.
  const loose = assistant.queueMutate("assistant-1", "add", { title: "count the loose rows", project: "demo" });
  digest = views().digest.join("\n");
  const line = views().digest.find((l) => /carries no wave|carry no wave/.test(l));
  assert.ok(line, "the digest carries the no wave line");
  assert.match(line, /1 open row carries no wave/);
  assert.match(line, new RegExp(`#${loose.task.id} count the loose rows`));
  assert.doesNotMatch(line, new RegExp(`#${withWave.task.id}`), "the row that has a wave is not counted");
  assert.match(line, /POST \/api\/assistant\/queue \{"action":"edit","id":\d+,"wave":"<wave id>","by":"assistant-1"\}/);
  assert.ok(chipOf(cardOf(loose.task.id)), "the loose row draws the chip");
  assert.equal(chipOf(cardOf(withWave.task.id)), "", "and the row with a wave still draws none");
});

test("every digest counts the open rows with no wave, and a done row with none is not counted", async (t) => {
  const { assistant } = await panel(t);
  assistant.queueMutate("assistant-1", "add", { title: "first loose row", project: "demo" });
  assistant.queueMutate("assistant-1", "add", { title: "second loose row", project: "demo" });
  const done = assistant.queueMutate("assistant-1", "add", { title: "a closed loose row", project: "demo" });
  assistant.queueMutate("assistant-1", "state", { id: done.task.id, state: "done" });
  const line = assistant.queueView("assistant-1").digest.find((l) => /carry no wave/.test(l));
  assert.match(line, /2 open rows carry no wave/);
  assert.doesNotMatch(line, /a closed loose row/);
});

// ---- the chip's own read -----------------------------------------------------------------------------------

test("the chip's read answers the same ranked candidates the add door offered", async (t) => {
  const { assistant } = await panel(t);
  const filed = assistant.queueMutate("assistant-1", "add", { title: "chip the no wave rows", project: "demo" });
  const sent = [];
  const routes = createQueueRoutes({
    assistant,
    config: { token: "queue-token" },
    sendJson: (res, status, payload) => sent.push({ status, payload }),
    readBody: async () => ({}),
    authorised: () => true,
  });
  const url = new URL(`http://127.0.0.1/api/assistant/queue/suggest?assistantId=assistant-1&task=${filed.task.id}`);
  assert.equal(await routes({ method: "GET", url: url.pathname }, {}, url.pathname, url), true);
  const answer = sent.at(-1);
  assert.equal(answer.status, 200);
  assert.equal(answer.payload.ok, true);
  assert.equal(answer.payload.suggest.waves[0].waveId, WAVE);
  assert.equal(answer.payload.suggest.waves[0].waveId, filed.suggest.waves[0].waveId, "one ranking, two doors");

  const missing = new URL("http://127.0.0.1/api/assistant/queue/suggest?assistantId=assistant-1&task=999");
  await routes({ method: "GET", url: missing.pathname }, {}, missing.pathname, missing);
  assert.equal(sent.at(-1).status, 404, "a row that is not in the queue is answered 404, not with an empty list");
});
