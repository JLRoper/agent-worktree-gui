// A PROSE ROW IS A LINK, NOT A TREE PREFERENCE (queue row 1201), read through the DRY RUN.
//
// The second measured symptom: `SPAWN AS moduleArgv5 KIND turnover ROW 1200 ...` cut nothing in the `moduleArgv5` tree,
// because the ROW token made the row's recorded tree the reuse key: the phrase never named a tree, and the line was
// reported dropped a minute later ("no job exists for the tree AS <phrase> this line cut"). The author's only way to
// get BOTH a fresh tree and a link was a keyless line with the row in its prose - which linked nothing at all.
//
// The fix is the prose link plus one rule: a row the BRIEF named is linked and nothing more, so the cut still makes the
// tree the line asked for. A `ROW <id>` token keeps its old meaning (the row's tree is preferred, the cut may go into
// it), because that spelling is the author saying "re-issue it where it was".
//
// What this file pins, through `spawnLineCheck` - the dry run that reports what `startSpawn` would do:
//
//   1. a brief naming one row is answered `row-prose`, sets `rowId` and `rowSource: "prose"`, and leaves the cut
//      FRESH (`existing: false`, the project target, the phrase intact);
//   2. the same line with `ROW <id>` still prefers the row's tree - the old promise is not changed;
//   3. a brief naming no row says nothing about a row, and a brief naming a row the queue cannot link is answered
//      `row-orphan` (the cut is accepted; the orphan is recorded at the cut);
//   4. a row's own KIND does not govern a cut that only mentioned it: a prose row filed `implementation` does not
//      refuse a `KIND research` line, while a `ROW <id>` line with the same disagreement is refused by name.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";

const TREE = "agent-worktree-gui/.worktrees/20261217_1605_KEY-741984_moduleArgvLimit";
const PROJECT = { name: "agent-worktree-gui", path: "agent-worktree-gui", mainBranch: "main", remote: "origin" };

async function board(t, { row = {}, queued = {} } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-spawn-prose-"));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, defaultCwd: dir },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [PROJECT],
    // THE BOARD'S OWN READ of the row's tree: unfinished work, so the ROW rule would prefer it.
    getRows: () => [{ path: TREE, branch: "20261217_1605_KEY-741984_moduleArgvLimit", project: PROJECT.name, verdict: "UNMERGED (2 commits)", ahead: 2, dirty: 0 }],
    onLog: () => {},
  });
  t.after(async () => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
    await rm(dir, { recursive: true, force: true });
  });
  const added = assistant.queueMutate("assistant-1", "add", { title: "the row the brief may name", state: "queued", ...queued }).task;
  // THE ROW CARRIES THE TREE the fixture's board also sees, so the ROW rule has something to prefer: that is the
  // difference the prose link must not inherit.
  const file = assistant.queuePathOf(assistant.assistantRecord("assistant-1"));
  const { readQueueFile, writeQueueFile } = await import("../lib/assistant/queue.js");
  const out = readQueueFile(file);
  const tasks = out.tasks.map((t) => (Number(t.id) === added.id ? { ...t, worktree: TREE, ...row } : t));
  writeQueueFile(file, tasks, out.nextId);
  return { assistant, id: added.id };
}

test("a brief naming one row links it and still cuts the tree the line asked for", async (t) => {
  const { assistant, id } = await board(t);
  const out = await assistant.spawnLineCheck({
    assistantId: "assistant-1",
    line: `SPAWN AS moduleArgv5 KIND research agent-worktree-gui | re-cut the work for row #${id} in a fresh tree`,
  });
  assert.equal(out.ok, true, JSON.stringify(out.reason));
  assert.equal(out.spec.rowId, id, "the row is the link");
  assert.equal(out.spec.rowSource, "prose", "and it was named in the brief, not the grammar");
  assert.equal(out.spec.existing, false, "the row's recorded tree did NOT re-point the cut");
  assert.equal(out.spec.target, "agent-worktree-gui", "the cut is still the project the line named");
  assert.equal(out.spec.phrase, "moduleArgv5", "and the phrase still names the tree");
  const note = out.checks.find((c) => c.code === "row-prose");
  assert.ok(note, "the answer says which row the cut will link");
  assert.equal(note.allowed, true);
  assert.match(String(note.reason), new RegExp(`row #${id}`));
  assert.doesNotMatch(String(note.reason), /reused/, "the cut is not a reuse of the row's tree");
});

test("a ROW token still prefers the row's recorded tree: the old spelling is not changed", async (t) => {
  const { assistant, id } = await board(t);
  const out = await assistant.spawnLineCheck({
    assistantId: "assistant-1",
    line: `SPAWN AS moduleArgv5 KIND research ROW ${id} agent-worktree-gui | re-issue the work`,
  });
  assert.equal(out.ok, true, JSON.stringify(out.reason));
  assert.equal(out.spec.rowId, id);
  assert.equal(out.spec.rowSource, null, "a ROW token is not a prose link");
  assert.equal(out.spec.existing, true, "the ROW rule reuses the row's tree");
  assert.equal(out.spec.target, TREE);
  assert.ok(out.checks.some((c) => c.code === "reuse"), "and the answer says so");
});

test("a brief naming no row says nothing about a row", async (t) => {
  const { assistant } = await board(t);
  const out = await assistant.spawnLineCheck({ assistantId: "assistant-1", line: "SPAWN KIND research agent-worktree-gui | a brief about nothing in the queue" });
  assert.equal(out.ok, true, JSON.stringify(out.reason));
  assert.equal(out.spec.rowId, null);
  assert.equal(out.spec.rowSource, null);
  assert.equal(out.checks.some((c) => c.code === "row-prose" || c.code === "row-orphan"), false);
});

test("a brief naming a row the queue cannot link is accepted, and the answer records the orphan", async (t) => {
  const { assistant, id } = await board(t, { row: { state: "done" } });
  const out = await assistant.spawnLineCheck({ assistantId: "assistant-1", line: `SPAWN KIND research agent-worktree-gui | the follow-up for row #${id}` });
  assert.equal(out.ok, true, "a mention is not a gate");
  assert.equal(out.spec.rowId, null, "nothing is linked");
  const note = out.checks.find((c) => c.code === "row-orphan");
  assert.ok(note, "the answer says the cut would start with no row");
  assert.equal(note.allowed, true);
  assert.match(String(note.reason), new RegExp(`#${id}`));
  assert.match(String(note.reason), /is done/);
});

test("a row's KIND does not govern a cut that only mentioned it, and a ROW token still does", async (t) => {
  const { assistant, id } = await board(t, { row: { kind: "implementation" } });
  const prose = await assistant.spawnLineCheck({ assistantId: "assistant-1", line: `SPAWN KIND research agent-worktree-gui | the work behind row #${id}` });
  assert.equal(prose.ok, true, `a mention must not refuse the cut: ${prose.reason}`);
  assert.equal(prose.spec.kind, "research", "the line's own kind stands");

  const token = await assistant.spawnLineCheck({ assistantId: "assistant-1", line: `SPAWN KIND research ROW ${id} agent-worktree-gui | the same work` });
  assert.equal(token.ok, false, "a ROW token is the line's own claim, so the mismatch is still refused");
  assert.equal(token.code, "kind-mismatch");
});
