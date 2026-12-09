// THE SPAWN LINE, DRY-RUN: what the cut would say about the exact line a writer is about to write.
//
// Queue row 933 was filed after a night of refused SPAWN lines: a missing KIND (twice on one row), a BUDGET token
// written after the row so "BUDGET 5400 agent-worktree-gui" was read as a project name, a ROW whose tree a live run
// held, a SPAWN IN on a tree with two uncommitted files, and a ROW that named a finished task. Not one of those was
// the work. Every one was the line, and every one was knowable before it was written.
//
// Queue row 935 then settled which of those are refusals at all: a ROW whose tree a live run holds is a HAND-OFF to a
// fresh tree (the ROW is a preference), while a PHRASE is a family key that names one tree and still refuses. Both
// halves are pinned in section 5 below.
//
// What this file pins:
//
//   1. THE PREAMBLE'S ONE LINE. The token order is built from `SPAWN_TOKEN_ORDER` (the parser's own table), printed
//      once, and its slots are in the order the parser reads them - not a second hand-written copy.
//   2. A LINE WITH NO KIND is refused by the dry run with the CUT's own sentence, compared to what `startSpawn`
//      actually throws for the same line.
//   3. A BUDGET BEFORE THE PROJECT parses, and the dry run reads the number rather than a project named "BUDGET".
//   4. A VALID LINE answers ok and starts nothing: no job, no queue write, no journal line, no branch, no worktree.
//   5. THE NIGHT'S REFUSALS, as a table: each case's dry-run sentence is the sentence the cut gives - from
//      `startSpawn`, from the real spawner (`assistantSpawnRun`), from `jobs.create`, or from the reuse rule the
//      spawner throws - so the dry run cannot promise a line the cut then refuses.
//   6. THE WIRE: the route takes POST {line} and GET ?line=, answers the dry run's object, and refuses a POST with no
//      line by name.
//
// Every repository here is real and under the OS temp dir. The project, the tree, the git measurement, the queue and
// the job store are the panel's own classes, not stubs, so "the cut would take this line" is measured from the code
// the cut runs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
import { Jobs } from "../lib/jobs.js";
import { createSpawn } from "../lib/features/spawn.js";
import { actionGrammar, parseActions, SPAWN_TOKEN_ORDER, spawnShapeLine, spawnSpecFromAction } from "../lib/assistant/actions.js";
import { kindMissingRefusal } from "../lib/branch-kind.js";
import { refusedLine } from "../lib/cut-refusal.js";
import { reuseDecision } from "../lib/spawn-reuse.js";
import { sentenceOf, treeFitnessRefusal } from "../lib/spawn-check.js";
import { readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { readSpawnLine, SPAWN_LINE_SHAPE } from "../lib/spawn-line.js";
import { spawnRemedyFor } from "../lib/assistant/spawn-remedy.js";
import { SPAWN_CHECK_PATH, createSpawnCheckRoutes } from "../routes/assistant-spawn-check.js";

const slash = (p) => String(p).replace(/\\/g, "/");

function gitRun(dir, ...args) {
  const email = ["tester", "example.invalid"].join(String.fromCharCode(64));
  return execFileSync("git", ["-C", dir, "-c", "user.name=Test", "-c", `user.email=${email}`, "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// A project with one real git checkout and one real worktree, a real Jobs store and a real Assistant. The spawner is
// the REAL one (`createSpawn`), so a case whose refusal lives inside the spawner compares against the spawner's own
// throw rather than against a paraphrase of it. It never cuts in these tests: every case that reaches it is refused
// before a tree exists.
function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-spawn-line-"));
  const checkout = slash(path.join(dir, "demo"));
  const tree = slash(path.join(checkout, ".worktrees", "fit-one-aaaa11"));
  mkdirSync(checkout, { recursive: true });
  mkdirSync(path.dirname(tree), { recursive: true });
  gitRun(checkout, "init", "-q", "-b", "main");
  writeFileSync(path.join(checkout, "README.md"), "seed\n");
  gitRun(checkout, "add", "-A");
  gitRun(checkout, "commit", "-q", "-m", "seed");
  gitRun(checkout, "worktree", "add", "-q", "-b", "wtgui/fit-one-aaaa11", tree);
  const project = { name: "demo", path: checkout, mainBranch: "main" };
  const config = { jobsFile: path.join(dir, "jobs.json"), defaultCwd: dir };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  // The gateway probe is the one thing the real spawner asks the world; a refusal from a gateway that is not there is
  // not what any case here is about, so it is answered as reachable.
  jobs.probe = async () => ({ reachable: true, capabilities: { runs: true } });
  const rows = [];
  const spawner = createSpawn({ getConfig: () => ({ defaultCwd: dir, remoteBranchPolicy: "allow" }), getProjects: () => [project], jobs, getRows: () => rows });
  const assistant = new Assistant({
    config: { ...config, assistantFile: path.join(dir, "assistant.json") },
    jobs,
    spawner: spawner.assistantSpawnRun,
    getProjects: () => [project],
    getRows: () => rows,
    getChildren: () => ({}),
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { dir, checkout, tree, project, jobs, rows, assistant };
}

const queueFileOf = (p, who = "assistant-1") => p.assistant.queuePathOf(p.assistant.assistantRecord(who));
const rowsOf = (p, who = "assistant-1") => readQueueFile(queueFileOf(p, who)).tasks;
const jobsInStore = (p) => [...p.jobs.jobs.values()];
const treesNow = (p) =>
  gitRun(p.checkout, "worktree", "list", "--porcelain")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("worktree "))
    .map((line) => slash(line.slice("worktree ".length).trim()));

// The cut for one parsed line, thrown by the REAL `startSpawn` on the same assistant the dry run was asked of.
async function cutFor(p, line, { assistantId = "assistant-1" } = {}) {
  const action = parseActions(line).spawn[0];
  assert.ok(action, `the fixture line parses as a SPAWN: ${line}`);
  try {
    await p.assistant.startSpawn(spawnSpecFromAction(action), { source: "test", assistantId });
    assert.fail(`the cut accepted the line it was supposed to refuse: ${line}`);
  } catch (e) {
    // The sentence the panel shows is the thrown MESSAGE (the refusal line, or `sentenceOf`'s reason+remedy). The
    // `reason` property, when there is one, can be the obstacle alone - so the message is what is compared.
    const said = String(e?.message || e?.reason || e || "");
    const reason = said.startsWith("refused, no tree cut: ") ? said.slice("refused, no tree cut: ".length) : said;
    assert.ok(reason, "the cut refused with a sentence");
    return { reason, error: e };
  }
}

// ---------------------------------------------------------------------------------------------
// 1. THE PREAMBLE'S ONE LINE, from the parser's own table
// ---------------------------------------------------------------------------------------------
test("the preamble prints the SPAWN token order once, built from the parser's own table", () => {
  const grammar = actionGrammar({ spawn: "auto" });
  const shapeLines = grammar.filter((l) => /^SPAWN\s/.test(l.trim()));
  assert.equal(shapeLines.length, 1, "ONE line states the shape, not three hand-written copies");
  assert.equal(shapeLines[0], spawnShapeLine(), "and it is the builder's line, byte for byte");
  assert.equal(SPAWN_LINE_SHAPE, spawnShapeLine(), "the dry run answers with the same line");
  // The slots, in the parser's order, in the line the model is told.
  const tokens = SPAWN_TOKEN_ORDER.map((t) => `[${t.token}]`);
  const at = tokens.map((token) => shapeLines[0].indexOf(token));
  assert.ok(at.every((i) => i >= 0), `every slot is printed: ${tokens.join(" ")}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at, "the slots are printed in the table's order");
  // Every slot the table names has a reader in the parser's own vocabulary, so a slot cannot be taught without one.
  const source = readFileSync(new URL("../lib/assistant/actions.js", import.meta.url), "utf8");
  for (const slot of SPAWN_TOKEN_ORDER) assert.match(source, new RegExp(`const ${slot.read} = `), `${slot.token} has its reader ${slot.read}`);
});

// ---------------------------------------------------------------------------------------------
// 2. A LINE WITH NO KIND: the cut's own sentence, from the cut's own function
// ---------------------------------------------------------------------------------------------
test("a line with no KIND is refused with the cut's own sentence, and nothing is cut", async (t) => {
  const p = fixture(t);
  const line = "SPAWN demo | write the docs";
  const dry = await p.assistant.spawnLineCheck({ line });
  assert.equal(dry.ok, false);
  assert.equal(dry.code, kindMissingRefusal().code);
  assert.equal(dry.reason, kindMissingRefusal().message, "the dry run quotes the one sentence every KIND-less SPAWN is refused with");
  const cut = await cutFor(p, line);
  assert.equal(cut.reason, dry.reason, "the cut throws the same reason the dry run reported");
  assert.equal(cut.error.message, refusedLine(dry.reason), "and it is the refusal line, cut nothing");
  assert.deepEqual(jobsInStore(p), [], "no job");
  assert.deepEqual(rowsOf(p), [], "no row was written and none was linked");
});

// ---------------------------------------------------------------------------------------------
// 3. BUDGET BEFORE THE PROJECT parses, and the number is read
// ---------------------------------------------------------------------------------------------
test("a line with BUDGET before the project parses, answers ok, and carries 5400 - not a project named BUDGET", async (t) => {
  const p = fixture(t);
  const line = "SPAWN KIND research BUDGET 5400 demo | answer the question in the report";
  const parsed = parseActions(line).spawn[0];
  assert.ok(parsed, "the line parses");
  assert.equal(parsed.target, "demo", "the project is the target");
  assert.equal(parsed.kind, "research");
  assert.equal(parsed.budget, 5400, "the budget token is read where the model put it");
  const dry = await p.assistant.spawnLineCheck({ line });
  assert.equal(dry.ok, true, `the line is accepted: ${dry.reason}`);
  assert.equal(dry.spec.budget, 5400);
  assert.equal(dry.spec.kind, "research");
  assert.equal(dry.spec.target, "demo");
});

// ---------------------------------------------------------------------------------------------
// 4. A VALID LINE ANSWERS OK AND STARTS NOTHING
// ---------------------------------------------------------------------------------------------
test("a valid line answers ok and starts nothing: no job, no queue write, no branch, no worktree", async (t) => {
  const p = fixture(t);
  const line = "SPAWN KIND research BUDGET 3600 demo | read the three reports and answer the question";
  const before = {
    queue: readFileSync(queueFileOf(p)),
    jobs: jobsInStore(p).length,
    journal: (p.assistant.journal || []).length,
    trees: treesNow(p),
    sessions: p.assistant.spawnIntents ? p.assistant.spawnIntents.length : 0,
  };
  const dry = await p.assistant.spawnLineCheck({ line });
  assert.equal(dry.ok, true, `the line is accepted: ${dry.reason}`);
  assert.equal(dry.reason, null);
  assert.equal(dry.spec.form, "SPAWN");
  assert.equal(dry.spec.budget, 3600);
  assert.deepEqual(readFileSync(queueFileOf(p)), before.queue, "the queue file is byte-identical");
  assert.equal(jobsInStore(p).length, before.jobs, "no job was created");
  assert.equal((p.assistant.journal || []).length, before.journal, "no journal line");
  assert.deepEqual(treesNow(p), before.trees, "no worktree was added");
  assert.equal(p.assistant.spawnIntents ? p.assistant.spawnIntents.length : 0, before.sessions, "no spawn debt was booked");
});

// ---------------------------------------------------------------------------------------------
// 5. THE NIGHT'S REFUSALS: the dry run and the cut agree, case by case
// ---------------------------------------------------------------------------------------------
test("the night's refusals agree between the dry run and the cut", async (t) => {
  const p = fixture(t);
  const cases = [];

  // (a) NO KIND - the sentence `startSpawn` throws.
  cases.push(await (async () => {
    const line = "SPAWN demo | do the work";
    const dry = await p.assistant.spawnLineCheck({ line });
    const cut = await cutFor(p, line);
    return { name: "a missing KIND", dry, cut: cut.reason, code: "kind-missing" };
  })());

  // (b) THE IN TREE PATH, AND THE MARKERS AFTER IT (queue row 1051; 11 of the 58 W0 refusals). On 2.17.2
  //     `SPAWN IN <path> KIND turnover` answered a target of `<path> KIND turnover` and the cut failed a beat later
  //     as a missing tree. The path now ends where the markers begin and every marker after it is read - pinned here
  //     on the parser AND on the dry run, and kept OUT of the refusal table below because the line is now legal.
  await (async () => {
    const line = `SPAWN IN ${p.tree} KIND turnover AS readerSendTailsR2 BUDGET 5400 | continue the row`;
    const parsed = parseActions(line).spawn[0];
    assert.ok(parsed, "the line parses");
    assert.equal(parsed.target, p.tree, "the tree path is the target, not the path plus the markers");
    assert.equal(parsed.kind, "turnover", "KIND after the path is read");
    assert.equal(parsed.phrase, "readerSendTailsR2", "AS after the path is read");
    assert.equal(parsed.budget, 5400, "BUDGET after the path is read");
    const dry = await p.assistant.spawnLineCheck({ line });
    assert.equal(dry.ok, true, `the dry run accepts it with the path read: ${JSON.stringify({ code: dry.code, reason: dry.reason })}`);
    assert.equal(dry.spec.target, p.tree);
    assert.equal(dry.spec.kind, "turnover");
    assert.equal(dry.spec.form, "SPAWN IN");
    // The markers BEFORE the path read too, and so does a quoted path: one grammar, two orders, one target.
    for (const before of [`SPAWN IN KIND turnover #${p.assistant.queueMutate("assistant-1", "add", { title: "the row read before the path" }).task.id} ${p.tree} | go`, `SPAWN IN "${p.tree}" | go`]) {
      const each = parseActions(before).spawn[0];
      assert.equal(each.target, p.tree, `the path is read in ${before}`);
      assert.equal(each.existing, true);
    }
  })();

  // (c) A ROW THAT HAS FINISHED - `spawnTaskCheck` through `cutForRow`.
  cases.push(await (async () => {
    const row = p.assistant.queueMutate("assistant-1", "add", { title: "a finished task" }).task;
    p.assistant.queueMutate("assistant-1", "state", { id: row.id, state: "done", reason: "closed" });
    const line = `SPAWN #${row.id} KIND research demo | do it again`;
    const dry = await p.assistant.spawnLineCheck({ line });
    const cut = await cutFor(p, line);
    assert.equal(dry.code, "task-done");
    return { name: "a ROW naming a finished task", dry, cut: cut.reason, code: "task-done" };
  })());

  // (d) THE PHRASE RULE REFUSED TO CUT A SECOND TREE - the only reuse refusal left after queue row 935 softened the
  //     ROW. A phrase is a family key that names one tree, so a phrase pointing at a landed tree still refuses the
  //     cut, even when a row asks for it. The refusal lives in the real spawner, so the cut side is
  //     `assistantSpawnRun` itself, reached through `startSpawn`, and its `reason` is compared.
  cases.push(await (async () => {
    const row = p.assistant.queueMutate("assistant-1", "add", { title: "the row that spelled a spent phrase" }).task;
    // The phrase's tree is on the board and its branch has landed. The line names a row that records NO tree, so the
    // ROW key has nothing to prefer and the PHRASE key is the one that answers.
    p.rows.push({
      path: slash(path.join(p.checkout, ".worktrees", "spawnPhraseCut-abc123")),
      branch: "wtgui/spawnPhraseCut-abc123",
      verdict: "MERGED (2 commits)",
      ahead: 0,
      dirty: 0,
      untracked: 0,
      project: "demo",
      live: false,
    });
    const line = `SPAWN AS spawnPhraseCut #${row.id} KIND research demo | carry the row further`;
    const dry = await p.assistant.spawnLineCheck({ line });
    assert.equal(dry.code, "reuse_phrase_landed", `the PHRASE rule answered: ${JSON.stringify({ code: dry.code, reason: dry.reason })}`);
    assert.match(dry.reason, /already names the tree/, "the PHRASE rule's own sentence");
    assert.match(dry.reason, /one phrase names one tree/, "and the remedy says why it cannot be a second tree");
    const cut = await cutFor(p, line);
    assert.equal(cut.reason, dry.reason, "the spawner throws exactly the dry run's sentence");
    p.rows.pop();
    return { name: "the PHRASE rule refusing a second tree", dry, cut: cut.reason, code: dry.code };
  })());

  // (e) THE ASSISTANT CAP - the hour's second refusal (row 928). Computed by `cutCapCheck` inside `cutForRow`, so the
  //     cut side is `startSpawn`'s own throw.
  cases.push(await (async () => {
    const row = p.assistant.queueMutate("assistant-1", "add", { title: "the fourth tree" }).task;
    for (let i = 1; i <= 4; i += 1) {
      const at = slash(path.join(p.dir, "trees", `live-${i}-bbbb22`));
      p.jobs.jobs.set(`job-live-${i}`, { id: `job-live-${i}`, thread: `wtgui-live-${i}`, status: "running", cwd: at, worktreePath: at, branch: `wtgui/live-${i}-bbbb22`, assistantId: "assistant-1", prompt: `live work ${i}`, lines: [], origin: { kind: "assistant-spawn" } });
    }
    const line = `SPAWN ROW ${row.id} KIND research demo | the fifth piece of work`;
    const dry = await p.assistant.spawnLineCheck({ line });
    assert.equal(dry.code, "tree_cap_assistant", `the assistant cap answered: ${JSON.stringify(dry)}`);
    assert.match(dry.reason, /4 live trees per assistant/, "the sentence names the reader's number");
    const cut = await cutFor(p, line);
    assert.equal(cut.reason, dry.reason, "cutForRow refuses with the sentence the dry run reported");
    for (let i = 1; i <= 4; i += 1) p.jobs.jobs.delete(`job-live-${i}`);
    return { name: "the assistant cap", dry, cut: cut.reason, code: "tree_cap_assistant" };
  })());

  // (g) AN IMPLEMENTATION AT THE ROOT - the one shape `planCut` refuses, and the predicate the dry run never asked
  //     (measured on 2.17.2: `ok: true` for this line while the checkout stands on main). Both sides now ask
  //     `jobs.cutPlanFor`, so the two sentences are the same one.
  cases.push(await (async () => {
    const line = "SPAWN KIND implementation demo | change the code";
    const dry = await p.assistant.spawnLineCheck({ line });
    assert.equal(dry.code, "implementation-at-root", `planCut answered on the dry run: ${JSON.stringify({ code: dry.code, reason: dry.reason })}`);
    const before = jobsInStore(p).length;
    const cut = await cutFor(p, line);
    // The spawner asks the cut plan BEFORE it makes a job (queue row 1053), so the refusal travels under its own code
    // and leaves no failed record behind: it is refused by name, never as a tree that was cut.
    assert.equal(cut.error.code, "implementation-at-root", "the keyless cut carries the refusal's own code");
    assert.equal(jobsInStore(p).length, before, "and no job record was left behind");
    return { name: "an implementation at the root", dry, cut: cut.reason, code: "implementation-at-root" };
  })());

  // (h) THE SAME CAP ON A KEYLESS LINE - the half that used to be skipped on both sides (queue row 1051). The line
  //     here is otherwise legal and names no row at all.
  cases.push(await (async () => {
    for (let i = 1; i <= 4; i += 1) {
      const at = slash(path.join(p.dir, "trees", `keyless-${i}-cccc33`));
      p.jobs.jobs.set(`job-keyless-${i}`, { id: `job-keyless-${i}`, thread: `wtgui-keyless-${i}`, status: "running", cwd: at, worktreePath: at, branch: `wtgui/keyless-${i}-cccc33`, assistantId: "assistant-1", prompt: `live work ${i}`, lines: [], origin: { kind: "assistant-spawn" } });
    }
    const line = "SPAWN KIND research demo | a fifth piece of work with no row";
    const dry = await p.assistant.spawnLineCheck({ line });
    assert.equal(dry.code, "tree_cap_assistant", `the keyless dry run answers the cap: ${JSON.stringify({ code: dry.code, reason: dry.reason })}`);
    const cut = await cutFor(p, line);
    assert.equal(cut.reason, dry.reason, "the keyless cut refuses with the dry run's own sentence");
    for (let i = 1; i <= 4; i += 1) p.jobs.jobs.delete(`job-keyless-${i}`);
    return { name: "the assistant cap on a keyless line", dry, cut: cut.reason, code: "tree_cap_assistant" };
  })());

  // (f) A SPAWN IN ON A DIRTY TREE IS NOT A REFUSAL (queue row 989). The dry run answers ok with a `tree_dirty`
  //     warning that names the files, and the cut's own gate answers null for the same facts - which is why this case
  //     is kept OUT of the refusal table below: the table's contract is that both sides refuse the line.
  await (async () => {
    gitRun(p.tree, "commit", "-q", "--allow-empty", "-m", "one unlanded commit");
    writeFileSync(path.join(p.tree, "one.txt"), "one\n");
    writeFileSync(path.join(p.tree, "two.txt"), "two\n");
    const line = `SPAWN IN ${p.tree} | keep working in that tree`;
    const dry = await p.assistant.spawnLineCheck({ line });
    assert.equal(dry.ok, true, `a dirty tree is warned, not refused: ${JSON.stringify({ code: dry.code, reason: dry.reason, checks: dry.checks })}`);
    const warning = (dry.checks || []).find((c) => c.code === "tree_dirty");
    assert.ok(warning, `the dirty warning is in the answer: ${JSON.stringify(dry.checks)}`);
    assert.equal(warning.allowed, true, "the warning is a NOTE, so ok stays true");
    assert.deepEqual([...warning.files].sort(), ["one.txt", "two.txt"], "the files are named on the answer");
    assert.match(warning.reason, /WARNED, not refused/);
    assert.equal(
      treeFitnessRefusal({ path: p.tree, branch: "wtgui/fit-one-aaaa11", dirty: 2, behind: 0, ahead: 1, main: "main" }),
      null,
      "the cut's gate answers null for the same tree, so no line is refused a beat later",
    );
    rmSync(path.join(p.tree, "one.txt"));
    rmSync(path.join(p.tree, "two.txt"));
  })();

  // The table's own contract: every case was compared, every dry run refused, and the two sides agree on the words.
  assert.ok(cases.length >= 5, `the table carries the night's refusals: ${cases.length}`);
  for (const c of cases) {
    assert.equal(c.dry.ok, false, `${c.name}: the dry run refuses`);
    assert.equal(typeof c.cut, "string", `${c.name}: the cut side is a sentence`);
    assert.ok(c.cut.includes(String(c.dry.reason).replace(/\.$/, "")) || c.dry.reason.includes(String(c.cut).replace(/\.$/, "")), `${c.name}: the two agree - dry "${c.dry.reason}" vs cut "${c.cut}"`);
  }

  // AND THE CASE THAT IS NO LONGER A REFUSAL (queue row 935): a row whose own tree a live run holds HANDS OFF to a
  // fresh tree. The dry run accepts the line with no reuse refusal, because the ROW is a preference and a row may
  // hold several trees. The cut side is proved with a real tree in test/spawn-reuse.test.js.
  const heldRow = p.assistant.queueMutate("assistant-1", "add", { title: "the row whose tree is held" }).task;
  const file = queueFileOf(p);
  const queued = readQueueFile(file);
  queued.tasks.find((r) => Number(r.id) === Number(heldRow.id)).worktree = p.tree;
  writeQueueFile(file, queued.tasks, queued.nextId);
  p.jobs.jobs.set("job-hold", { id: "job-hold", thread: "wtgui-elsewhere", status: "running", cwd: p.tree, worktreePath: p.tree, prompt: "another row's work", lines: [], origin: { kind: "assistant-spawn" } });
  const handOff = await p.assistant.spawnLineCheck({ line: `SPAWN #${heldRow.id} KIND research demo | carry the row further` });
  assert.equal(handOff.ok, true, `a held row tree is a hand-off, not a refusal: ${JSON.stringify({ code: handOff.code, reason: handOff.reason, checks: handOff.checks })}`);
  assert.equal(handOff.checks.some((c) => String(c.code || "").startsWith("reuse_")), false, "no reuse check refuses it");
  p.jobs.jobs.delete("job-hold");
  // The reuse case's own row, checked directly so the table above cannot pass on a substring alone.
  const row = rowsOf(p).find((r) => String(r.worktree || "") === p.tree) || null;
  assert.ok(row, "the held row's tree is still in the queue");
});

// ---------------------------------------------------------------------------------------------
// 5b. THE REMEDY: a refused line's fix IS a line, and feeding it back is accepted (queue row 1051)
// ---------------------------------------------------------------------------------------------
test("a refused line's remedy is the line rewritten, and feeding it back to the dry run is accepted", async (t) => {
  const p = fixture(t);
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "the row the remedy names", kind: "research" }).task;
  gitRun(p.checkout, "commit", "-q", "--allow-empty", "-m", "a second commit");
  const head = gitRun(p.checkout, "rev-parse", "HEAD").trim();
  // A commit NO branch carries: the pin that is still refused (a sha a branch carries is a legal cut point since
  // queue row 1053, so the remedy's fixture has to be the shape the refusal is actually about).
  gitRun(p.checkout, "checkout", "-q", "--detach", head);
  writeFileSync(path.join(p.checkout, "loose.txt"), "loose\n");
  gitRun(p.checkout, "add", "-A");
  gitRun(p.checkout, "commit", "-q", "-m", "loose work");
  const loose = gitRun(p.checkout, "rev-parse", "HEAD").trim();
  gitRun(p.checkout, "checkout", "-q", "main");
  // The boundary, pinned here too: the sha a branch carries is ACCEPTED by the dry run, so the refusal list below
  // cannot quietly go on refusing it.
  const carried = await p.assistant.spawnLineCheck({ line: `SPAWN FROM ${head.slice(0, 10)} KIND research demo | read the history` });
  assert.equal(carried.ok, true, `a sha a branch carries is a cut point: ${JSON.stringify({ code: carried.code, reason: carried.reason })}`);
  const lines = [
    "SPAWN demo | write the docs",
    "SPAWN KIND research BUDGET 0 demo | answer the question",
    `SPAWN FROM ${loose.slice(0, 10)} KIND research demo | read the history`,
    `SPAWN #${row.id} KIND implementation demo | change the code`,
    "SPAWN KIND implementation demo | change the code",
    `SPAWN #${row.id} ROW ${Number(row.id) + 1} KIND research demo | two rows`,
  ];
  const proved = [];
  for (const line of lines) {
    const dry = await p.assistant.spawnLineCheck({ line });
    assert.equal(dry.ok, false, `the fixture line is refused: ${line} -> ${JSON.stringify({ ok: dry.ok, code: dry.code })}`);
    const record = await p.assistant.spawnRefusalRecord({ rawLine: line, refusal: { code: dry.code, reason: dry.reason, remedy: dry.remedy }, who: "assistant-1" });
    assert.ok(record, `the refusal leaves a record: ${line}`);
    assert.ok(String(record.why || "").length > 0, `the record says what it changed: ${line}`);
    assert.ok(record.line, `the remedy is a LINE, not a sentence: ${line} -> ${JSON.stringify(record)}`);
    assert.equal(parseActions(record.line).spawn.length, 1, `the remedy parses as exactly one SPAWN: ${record.line}`);
    const again = await p.assistant.spawnLineCheck({ line: record.line });
    assert.equal(again.ok, true, `the remedy is accepted where the original was refused: ${record.line} -> ${JSON.stringify({ code: again.code, reason: again.reason })}`);
    proved.push({ line, remedy: record.line, why: record.why });
  }
  assert.equal(proved.length, lines.length, "every line-shaped refusal carried a rewritten line");
  // A sha's remedy for the shape that is still refused (a commit NO branch carries) is a line without the pin; the
  // branch-carrying sha never reaches a remedy, because it is a cut point now and the dry run above accepted it.
  const fromSha = proved.find((x) => x.line.includes("FROM ") && x.line.includes(loose.slice(0, 10)));
  assert.ok(fromSha, "the loose pin is one of the refused lines");
  assert.match(fromSha.remedy, /^SPAWN .*KIND research /, `the loose pin's remedy keeps the line and drops FROM: ${fromSha.remedy}`);
  assert.doesNotMatch(fromSha.remedy, /FROM /, "and never repeats the commit");
  // A STATE refusal is not rewritable, and says so rather than inventing a line that would refuse again.
  const state = await p.assistant.spawnRefusalRecord({
    rawLine: "SPAWN KIND research demo | answer",
    refusal: { code: "tree_cap_assistant", reason: "the assistant cap fired", remedy: "settle a run, or raise Live trees per assistant in Settings" },
    who: "assistant-1",
  });
  assert.equal(state.line, null, "no line fixes a cap");
  assert.match(state.why, /settle a run/, "the cut's own remedy sentence is the record's answer");
  // An id that exists in two queues is quoted QUALIFIED (`task <assistant>#<id>`), never bare: ids are per queue.
  const twoQueues = spawnRemedyFor({
    rawLine: "SPAWN #7 KIND research demo | go",
    spec: spawnSpecFromAction(parseActions("SPAWN #7 KIND research demo | go").spawn[0]),
    refusal: { code: "task-foreign", reason: "row #7 is assistant-2's", remedy: "cut it on assistant-2's thread" },
    stores: { rowQueues: [{ assistantId: "assistant-1", id: 7 }, { assistantId: "assistant-2", id: 7 }] },
  });
  assert.equal(twoQueues.line, "SPAWN KIND research demo | go", "the foreign id is dropped from the line: " + twoQueues.line);
  assert.match(twoQueues.note, /task assistant-1#7/, "the asking queue's name is quoted: " + twoQueues.note);
  assert.match(twoQueues.note, /task assistant-2#7/, "and the other queue's: " + twoQueues.note);
});

// ---------------------------------------------------------------------------------------------
// 6. THE WIRE: POST {line} and GET ?line= both answer the dry run, and a POST with no line is refused
// ---------------------------------------------------------------------------------------------
test("the route takes the raw line by POST and by GET, and a POST with no line is refused by name", async (t) => {
  const p = fixture(t);
  const call = async ({ method = "POST", body = null, query = "", token = "tok-line" } = {}) => {
    const out = { status: null, body: null, handled: false };
    const handler = createSpawnCheckRoutes({
      assistant: p.assistant,
      getProjects: () => [p.project],
      config: { token: "tok-line" },
      sendJson: (res, status, payload) => {
        out.status = status;
        out.body = payload;
      },
      readBody: async () => body,
      authorised: (req, want) => req.headers["x-panel-token"] === want,
    });
    const url = new URL(`http://localhost${SPAWN_CHECK_PATH}${query}`);
    out.handled = await handler({ method, headers: { "x-panel-token": token } }, {}, SPAWN_CHECK_PATH, url);
    return out;
  };
  const line = "SPAWN KIND research demo | answer the question";
  const posted = await call({ method: "POST", body: { line } });
  assert.equal(posted.status, 200);
  assert.equal(posted.body.ok, true, `the POST form answers the dry run: ${posted.body.reason}`);
  assert.equal(posted.body.spec.kind, "research");
  const got = await call({ method: "GET", query: `?line=${encodeURIComponent(line)}` });
  assert.equal(got.status, 200);
  assert.equal(got.body.ok, true);
  const empty = await call({ method: "POST", body: {} });
  assert.equal(empty.status, 400);
  assert.match(empty.body.error, /pass \{ line: "SPAWN \.\.\." \}/);
  const unauthorised = await call({ method: "POST", body: { line }, token: "wrong" });
  assert.equal(unauthorised.status, 403);
  const wrapped = await call({ method: "PUT", body: { line } });
  assert.equal(wrapped.status, 405);
  // Nothing the route did started a job or wrote the queue.
  assert.deepEqual(jobsInStore(p), []);
  assert.deepEqual(rowsOf(p), []);
});

// A line that is not a SPAWN is refused with the shape, and readSpawnLine's own sentence names the line.
test("a line that is not a SPAWN is refused with the shape rather than answered", () => {
  const read = readSpawnLine("please spawn a worker when you can");
  assert.equal(read.ok, false);
  assert.equal(read.code, "line-not-spawn");
  assert.match(read.reason, /does not begin with the word SPAWN/);
  assert.equal(read.remedy, `write the line in the grammar's order: ${spawnShapeLine()}`);
  assert.equal(readSpawnLine("").code, "line-empty");
});
