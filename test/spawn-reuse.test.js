// One job, one tree: the ROW is a preference, the PHRASE is a key, and neither is words shared between two briefs.
//
// A SPAWN names a job, not a directory. The rule this file pins was measured on 2026-11-30: three `SPAWN KIND research AS`
// lines were placed in OTHER rows' trees because the briefs shared the words admin, agent, card, detail, fix and
// json, while the spelled phrase never cut a tree. Row 828's worker edited row 797's branch twice and row 818's
// landed branch once. A shared word is not a key; a row and a phrase are.
//
// Queue row 935 (reader decision, 2026-12-04) settled what each key MEANS. The ROW is a preference: a tree it
// records that can take the job is reused, and one that cannot (landed, a per-round review branch, held by a live
// run, unfit) is left with its reason on the note while the cut goes on to a fresh tree. The PHRASE is a key that
// never softens: one phrase names one tree, so a phrase naming a tree a worker cannot use is a refusal. The one
// exception is the phrase that names a tree the ROW itself just left: that family is spent, and the hand-off cut is
// named from the row's title rather than refusing the row that owns it.
//
// The pure half drives `reuseDecision` with no git at all: three overlapping briefs, a re-issued row, a phrase
// that names a tree, a phrase that names nothing, a landed tree, a held tree, an unfit tree, a row with several
// trees, and the hand-off beside a landed one. The integration half drives the REAL spawner (lib/features/spawn.js
// `assistantSpawnRun` -> lib/jobs.js `create` -> a real `git worktree add`) through the placements that matter:
//
//   1. a queue row re-issued runs in the tree the ROW itself records, even when another tree's words overlap it;
//   2. a `SPAWN KIND research AS <phrase>` whose tree is only in the job store (the scan has not seen it yet) reuses that tree;
//   3. a row whose tree LANDED cuts a fresh tree beside it, and the phrase derived from its title does not refuse
//      the hand-off or name a second tree under the spent family.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { Assistant } from "../lib/assistant.js";
import { createSpawn } from "../lib/features/spawn.js";
import { camelPhrase, rowTitle, treeSlug } from "../lib/tree-slug.js";
import { phraseTreeName, reuseDecision, reuseKeyPaths, REUSE_RULES } from "../lib/spawn-reuse.js";
import { addTask, writeQueueFile } from "../lib/assistant/queue.js";

const slash = (p) => String(p).replace(/\\/g, "/");

// ---- the pure half: a project, three trees and job summaries --------------------------------------------
const PROJECT = { name: "demo", path: "/repos/demo", mainBranch: "main" };
const treeRow = (name, tag, extra = {}) => ({
  path: `/repos/demo/.worktrees/${name}-${tag}`,
  branch: `wtgui/${name}-${tag}`,
  verdict: "UNMERGED (2 commits)",
  ahead: 2,
  dirty: 0,
  untracked: 0,
  project: "demo",
  ...extra,
});
const jobIn = (tree, extra = {}) => ({
  id: `job-${String(tree.path).split("/").pop()}`,
  status: "done",
  cwd: tree.path,
  worktreePath: tree.path,
  branch: tree.branch,
  prompt: "work already done in this tree",
  ...extra,
});

// The three briefs from the measured defect: every pair shares the ordinary English a matcher used to call a task.
const GENERIC = ["admin", "agent", "card", "detail", "fix", "json"];
const BRIEFS = [
  "Fix the admin agent card detail json in the panel",
  "The agent card detail fix for json admin",
  "Admin detail json: fix the agent card",
];
const THREE = [
  treeRow("fix-admin-agent-card", "aaa111"),
  treeRow("fix-agent-card-detail", "bbb222"),
  treeRow("json-admin-detail-fix", "ccc333"),
];

// ---------------------------------------------------------------------------------------------
// 1. three briefs that share generic words reuse nothing
// ---------------------------------------------------------------------------------------------
test("three briefs that share generic words reuse nothing, because neither a row nor a phrase names a tree", () => {
  const jobs = THREE.map((tree) => jobIn(tree, { prompt: `fix the admin agent card detail json in ${tree.branch}` }));
  for (const brief of BRIEFS) {
    const decision = reuseDecision({ task: brief, rows: THREE, jobs, project: PROJECT, mainBranch: "main" });
    assert.equal(decision.reuse, null, `no tree may be reused for: ${brief}`);
    assert.equal(decision.refusal, null, "and nothing is refused: the cut is free to make a fresh tree");
    assert.equal(decision.note, "", "and the card says nothing about a reuse that did not happen");
  }
  assert.deepEqual(reuseKeyPaths({ rows: THREE, jobs, project: PROJECT }), [], "no key, no tree measured");
});

// ---------------------------------------------------------------------------------------------
// 2. the same row re-issued reuses its own tree, not the tree whose words overlap
// ---------------------------------------------------------------------------------------------
test("the same row re-issued reuses the tree the row records, never a tree whose words overlap", () => {
  const mine = treeRow("row828OnMain", "78d7f9");
  const other = THREE[1];
  const rows = [other, mine];
  const jobs = [jobIn(other, { prompt: "fix the admin agent card detail json" })];

  const decision = reuseDecision({ task: BRIEFS[0], row: { id: 828, worktree: mine.path }, rows, jobs, project: PROJECT, mainBranch: "main" });
  assert.equal(decision.rule, REUSE_RULES.ROW);
  assert.equal(decision.reuse?.path, mine.path, "the row's own tree, not the overlapping one");
  assert.equal(decision.reuse?.branch, mine.branch);
  assert.match(decision.note, /reused the tree row #828 already had/);
  assert.match(decision.note, /a second tree was not cut/);

  // The phrase is a FALLBACK, not an override: a spelled phrase names no tree here, and the row's tree still wins.
  const withPhrase = reuseDecision({ task: BRIEFS[0], phrase: "spawnPhraseCut", row: { id: 828, worktree: mine.path }, rows, jobs, project: PROJECT, mainBranch: "main" });
  assert.equal(withPhrase.reuse?.path, mine.path);
  assert.equal(withPhrase.rule, REUSE_RULES.ROW);
});

// ---------------------------------------------------------------------------------------------
// 3. the phrase names one exact directory; names none means a fresh cut
// ---------------------------------------------------------------------------------------------
test("a phrase reuses the exact directory it names, and a phrase that names no tree is a fresh cut", () => {
  const mine = treeRow("spawnPhraseCut", "983d11");
  const rows = [mine];
  assert.match("spawnPhraseCut-983d11", phraseTreeName("spawnPhraseCut"));
  assert.equal(phraseTreeName("spawn phrase"), null, "a phrase is one camelCase token");

  const reuse = reuseDecision({ phrase: "spawnPhraseCut", rows, project: PROJECT, mainBranch: "main" });
  assert.equal(reuse.rule, REUSE_RULES.PHRASE);
  assert.equal(reuse.reuse?.path, mine.path);
  assert.match(reuse.note, /reused the tree the phrase `spawnPhraseCut` already names/);

  const fresh = reuseDecision({ phrase: "spawnPhraseCut", rows: [treeRow("anotherTask", "abc999")], project: PROJECT, mainBranch: "main" });
  assert.equal(fresh.reuse, null);
  assert.equal(fresh.refusal, null);
  assert.equal(fresh.note, "", "a phrase that names no tree cuts one, and says nothing");
});

// ---------------------------------------------------------------------------------------------
// 4. THE ROW IS A PREFERENCE: a tree it cannot use is LEFT, not a refusal
// ---------------------------------------------------------------------------------------------
test("a row whose own tree has landed cuts a fresh tree beside it, and the note says why it was left", () => {
  const landed = treeRow("row828OnMain", "78d7f9", { verdict: "MERGED (1 commit)", ahead: 0 });
  const decision = reuseDecision({ row: { id: 828, worktree: landed.path }, rows: [landed], project: PROJECT, mainBranch: "main" });
  assert.equal(decision.reuse, null, "a landed tree does not take a worker");
  assert.equal(decision.refusal, null, "and the row is not refused: reuse is a preference, never a requirement");
  assert.match(decision.note, /row #828's tree .*cannot take the job \(its branch has landed \(MERGED \(1 commit\)\)\)/);
  assert.match(decision.note, /a fresh tree is cut beside it/);
  assert.deepEqual(decision.left.map((t) => [t.path, t.kind]), [[landed.path, "landed"]], "the tree is left, with its reason");
  assert.equal(decision.phrase, null, "no phrase was spelled, so the row's title names the cut");
});

test("a row whose recorded tree holds nothing is a FIRST cut, and one that holds commits is still the re-issue (queue row 1817)", () => {
  // THE SHAPE ROW 1814's TREE HAD: cut from main, clean, no commit of its own.
  const empty = treeRow("row828OnMain", "78d7f9", { verdict: "NO COMMITS", ahead: 0, dirty: 0, untracked: 0 });
  const decision = reuseDecision({ phrase: "turnFoldGate", row: { id: 828, worktree: empty.path }, rows: [empty], project: PROJECT, mainBranch: "main" });
  assert.equal(decision.reuse, null, "a tree with nothing in it is not a tree to go into");
  assert.equal(decision.refusal, null, "and the row is not refused: this is the hand-off, not an obstacle");
  assert.equal(decision.left[0].kind, "empty", "the case is named, so a reader can tell it from landed work");
  assert.match(decision.note, /row #828's tree .*cannot take the job \(it holds no commit of its own and nothing uncommitted, so this is a FIRST cut rather than a re-issue\)/);
  assert.match(decision.note, /a fresh tree is cut beside it/);
  assert.equal(decision.phrase, "turnFoldGate", "the phrase the line spelled still names the fresh cut");

  // A TREE THAT HOLDS COMMITS IS UNCHANGED: the re-issue, reused, with the row's own note.
  const working = treeRow("row828OnMain", "78d7f9");
  const reissue = reuseDecision({ row: { id: 828, worktree: working.path }, rows: [working], project: PROJECT, mainBranch: "main" });
  assert.equal(reissue.rule, REUSE_RULES.ROW);
  assert.equal(reissue.reuse?.path, working.path, "commits of its own: the same tree takes the worker, as before");

  // AN UNMEASURED COUNT IS NOT A ZERO: nobody counted this tree's commits, so it is never cut over on a guess.
  const unmeasured = treeRow("row828OnMain", "78d7f9", { ahead: null, verdict: "" });
  const guess = reuseDecision({ row: { id: 828, worktree: unmeasured.path }, rows: [unmeasured], project: PROJECT, mainBranch: "main" });
  assert.equal(guess.reuse?.path, unmeasured.path, "a tree whose commits nobody counted is reused, never replaced");

  // THE PHRASE THAT NAMES THE ROW'S OWN EMPTY TREE: the family is spent, so the hand-off is named by the row's title
  // - a second `turnFoldGate-<tag>` would make one phrase name two directories.
  const phrased = treeRow("turnFoldGate", "78d7f9", { verdict: "NO COMMITS", ahead: 0, dirty: 0, untracked: 0 });
  const owned = reuseDecision({ phrase: "turnFoldGate", row: { id: 828, worktree: phrased.path }, rows: [phrased], project: PROJECT, mainBranch: "main" });
  assert.equal(owned.reuse, null);
  assert.equal(owned.refusal, null, "the row's own empty tree is never a refusal");
  assert.equal(owned.phrase, null, "the phrase is spent on the empty directory it names");
  assert.match(owned.note, /the phrase `turnFoldGate` keeps naming/);
  assert.match(owned.note, /named from the row's own title/);

  // THE PHRASE STILL NAMES AN EMPTY TREE IT GIVES (queue row 1817): the key the reader spelled is the tree the line
  // asked for, so a second dispatch of one phrase goes back into the tree that phrase already names - even with no
  // commit in it yet. The ROW is where an empty tree is left, and this phrase names no row's tree here.
  const foreign = treeRow("turnFoldGate", "98aabb", { verdict: "NO COMMITS", ahead: 0, dirty: 0, untracked: 0 });
  const named = reuseDecision({ phrase: "turnFoldGate", rows: [foreign], project: PROJECT, mainBranch: "main" });
  assert.equal(named.refusal, null, "an empty tree the phrase names is not a refusal: the phrase owns it");
  assert.equal(named.reuse?.path, foreign.path, "the phrase's own tree takes the worker, as it always did");
  assert.equal(named.rule, REUSE_RULES.PHRASE);

  // ---- and the counts are GIT'S, never the stale row's (queue rows 952 and 1817) -----------------------------
  // The scanned row says NO COMMITS with `ahead: 0` and `dirty: 0` a minute after a worker committed. The empty-tree
  // rule reads exactly those two numbers, so on the row alone it would cut a fresh tree beside the work.
  const stale = treeRow("row828OnMain", "78d7f9", { verdict: "NO COMMITS", ahead: 0, dirty: 0, untracked: 0 });
  const committed = reuseDecision({
    row: { id: 828, worktree: stale.path },
    rows: [stale],
    project: PROJECT,
    mainBranch: "main",
    measured: () => ({ read: true, ahead: 1, dirty: 0, behind: 0, branch: stale.branch }),
  });
  assert.equal(committed.reuse?.path, stale.path, "git counted a commit: this is the RE-ISSUE, not a first cut");
  assert.equal(committed.left.length, 0, "and the tree was not passed over");

  const sevenFiles = reuseDecision({
    row: { id: 828, worktree: stale.path },
    rows: [stale],
    project: PROJECT,
    mainBranch: "main",
    measured: () => ({ read: true, ahead: 0, dirty: 7, behind: 0, branch: stale.branch }),
  });
  assert.equal(sevenFiles.reuse?.path, stale.path, "seven modified files are the RESUME (queue row 899), never a first cut");
  assert.equal(sevenFiles.left.length, 0, "nothing was left behind on the way");

  // The other direction, so a stale row cannot send a worker back into a tree that holds nothing either.
  const optimistic = treeRow("row828OnMain", "78d7f9", { verdict: "UNMERGED (1 commit)", ahead: 1, dirty: 0 });
  const emptied = reuseDecision({
    row: { id: 828, worktree: optimistic.path },
    rows: [optimistic],
    project: PROJECT,
    mainBranch: "main",
    measured: () => ({ read: true, ahead: 0, dirty: 0, behind: 0, branch: optimistic.branch }),
  });
  assert.equal(emptied.reuse, null, "git says nothing is in the tree: a first cut, not a re-issue");
  assert.equal(emptied.left[0].kind, "empty");

  // A count git could not read is UNMEASURED, and an unmeasured tree is never cut over: the row's count stands and
  // the tree is reused, which leaves the work where it is.
  const unread = reuseDecision({
    row: { id: 828, worktree: optimistic.path },
    rows: [optimistic],
    project: PROJECT,
    mainBranch: "main",
    measured: () => ({ read: false, ahead: null, dirty: 0, behind: null, branch: null }),
  });
  assert.equal(unread.reuse?.path, optimistic.path, "a read that failed says nothing about the tree");
  assert.equal(unread.left.length, 0);
});

test("a live run in the row's tree hands that job off to a fresh tree, naming the run that holds it", () => {
  const mine = treeRow("row828OnMain", "78d7f9");
  const jobs = [jobIn(mine, { id: "job-5962", status: "running", thread: "thread-abc" })];
  const decision = reuseDecision({ row: { id: 828, worktree: mine.path }, rows: [mine], jobs, project: PROJECT, mainBranch: "main" });
  assert.equal(decision.reuse, null);
  assert.equal(decision.refusal, null, "a held tree is a reason to cut a fresh one, not a refusal");
  assert.equal(decision.left[0].kind, "held");
  assert.match(decision.note, /job-5962 on thread thread-abc/, "the holder is named, so the reader knows which run to wait on");
  assert.match(decision.note, /a fresh tree is cut beside it/);
});

test("a row's unfit tree hands off too: the fitness sentence is a reason, not a refusal", () => {
  const mine = treeRow("row828OnMain", "78d7f9");
  const decision = reuseDecision({ row: { id: 828, worktree: mine.path }, rows: [mine], project: PROJECT, mainBranch: "main", unfit: () => "3 uncommitted files" });
  assert.equal(decision.refusal, null);
  assert.equal(decision.left[0].kind, "unfit");
  assert.match(decision.note, /3 uncommitted files/);
  assert.match(decision.note, /a fresh tree is cut beside it/);
});

test("a row with several trees reuses the first one that can take the job, its current tree first", () => {
  const landed = treeRow("row828OnMain", "78d7f9", { verdict: "MERGED (1 commit)", ahead: 0 });
  const open = treeRow("row828SecondFeature", "aa22bb");
  const row = {
    id: 828,
    worktree: landed.path,
    trees: [
      { path: landed.path, branch: landed.branch, kind: "turnover", reason: "the cut", at: "2026-12-01T10:00:00Z" },
      { path: open.path, branch: open.branch, kind: "implementation", reason: "a second feature that merges later", at: "2026-12-02T10:00:00Z" },
    ],
  };
  const decision = reuseDecision({ row, rows: [landed, open], project: PROJECT, mainBranch: "main" });
  assert.equal(decision.rule, REUSE_RULES.ROW);
  assert.equal(decision.reuse?.path, open.path, "the row's other tree can take the job, so no third tree is cut");
  assert.match(decision.note, /reused the tree row #828 already had/);
  assert.deepEqual(decision.left.map((t) => t.kind), ["landed"], "the landed tree is recorded as left");
  assert.deepEqual(reuseKeyPaths({ row, rows: [landed, open], jobs: [] }), [landed.path, open.path], "every tree the row records is measured for fitness");
});

// ---------------------------------------------------------------------------------------------
// 5. THE PHRASE IS A KEY: one phrase names one tree, and that never softens
// ---------------------------------------------------------------------------------------------
test("a phrase that names a landed tree is refused by the PHRASE rule", () => {
  const landed = treeRow("spawnPhraseCut", "983d11", { verdict: "MERGED (3 commits)", ahead: 0 });
  const decision = reuseDecision({ phrase: "spawnPhraseCut", rows: [landed], project: PROJECT, mainBranch: "main" });
  assert.equal(decision.reuse, null);
  assert.equal(decision.refusal?.rule, REUSE_RULES.PHRASE);
  assert.equal(decision.refusal?.code, "reuse_phrase_landed");
  assert.match(decision.refusal.reason, /PHRASE rule refused/);
  assert.match(decision.refusal.reason, /has landed/);
  assert.match(decision.refusal.remedy, /one phrase names one tree/);
});

test("a phrase naming a landed tree refuses the cut even when a row asks, because it is a different family", () => {
  const landed = treeRow("spawnPhraseCut", "983d11", { verdict: "MERGED (3 commits)", ahead: 0 });
  const rowLanded = treeRow("row830Own", "aa11bb", { verdict: "MERGED (1 commit)", ahead: 0 });
  const decision = reuseDecision({
    phrase: "spawnPhraseCut",
    row: { id: 830, worktree: rowLanded.path },
    rows: [landed, rowLanded],
    project: PROJECT,
    mainBranch: "main",
  });
  assert.equal(decision.refusal?.code, "reuse_phrase_landed");
  assert.match(decision.refusal.reason, /the phrase `spawnPhraseCut` already names the tree /);
  assert.match(decision.refusal.remedy, /one phrase names one tree/);
});

test("a row's landed tree is not refused by the phrase it was named with: the family is spent, the row's title names the hand-off", () => {
  const landed = treeRow("carryTheRowFurther", "983d11", { verdict: "MERGED (2 commits)", ahead: 0 });
  const decision = reuseDecision({
    phrase: "carryTheRowFurther",
    row: { id: 935, worktree: landed.path },
    rows: [landed],
    project: PROJECT,
    mainBranch: "main",
  });
  assert.equal(decision.reuse, null);
  assert.equal(decision.refusal, null, "the phrase the ROW itself was named with does not refuse its hand-off");
  assert.equal(decision.phrase, null, "the phrase already names the landed tree, so it cannot name the new one");
  assert.match(decision.note, /the phrase `carryTheRowFurther` keeps naming /);
  assert.match(decision.note, /named from the row's own title/);
});

test("a phrase that names a tree a live run holds is still refused by the PHRASE rule", () => {
  const mine = treeRow("spawnPhraseCut", "983d11");
  const jobs = [jobIn(mine, { id: "job-77", status: "running", thread: "thread-xyz" })];
  const decision = reuseDecision({ phrase: "spawnPhraseCut", rows: [mine], jobs, project: PROJECT, mainBranch: "main" });
  assert.equal(decision.reuse, null);
  assert.equal(decision.refusal?.code, "reuse_phrase_held");
  assert.match(decision.refusal.reason, /job-77 on thread thread-xyz/);
  assert.match(decision.refusal.remedy, /one phrase names one tree/);
});

test("a phrase tree a STALE base makes unfit is a refusal by the PHRASE rule, not a fresh cut", () => {
  const mine = treeRow("spawnPhraseCut", "983d11");
  const decision = reuseDecision({
    phrase: "spawnPhraseCut",
    rows: [mine],
    project: PROJECT,
    mainBranch: "main",
    // A dirty tree is not unfit any more (queue row 989); the one obstacle left is a base main left far behind.
    unfit: () => "51 commits behind main",
  });
  assert.equal(decision.reuse, null);
  assert.equal(decision.refusal?.rule, REUSE_RULES.PHRASE);
  assert.equal(decision.refusal?.code, "reuse_phrase_unfit");
  assert.match(decision.refusal.reason, /PHRASE rule refused/);
  assert.match(decision.refusal.reason, /51 commits behind main/);
  assert.match(decision.refusal.remedy, /FRESH tree under a different phrase/);
});

// ---------------------------------------------------------------------------------------------
// 6. the store's own record of the phrase's tree is enough (the scan has not seen it yet)
// ---------------------------------------------------------------------------------------------
test("the store record of a phrase's tree is enough to reuse it before the board has a row", () => {
  const justCut = { path: "/repos/demo/.worktrees/spawnPhraseCut-abc123", branch: "wtgui/spawnPhraseCut-abc123" };
  const jobs = [jobIn(justCut, { id: "job-1", status: "done" })];
  const decision = reuseDecision({ phrase: "spawnPhraseCut", rows: [], jobs, project: PROJECT, mainBranch: "main" });
  assert.equal(decision.rule, REUSE_RULES.PHRASE);
  assert.equal(decision.reuse?.path, justCut.path);
  assert.deepEqual(reuseKeyPaths({ phrase: "spawnPhraseCut", rows: [], jobs }), [justCut.path]);
});

test("a row whose recorded tree is gone falls through to the phrase instead of blocking the cut", () => {
  const mine = treeRow("spawnPhraseCut", "983d11");
  const decision = reuseDecision({
    phrase: "spawnPhraseCut",
    row: { id: 830, worktree: "/repos/demo/.worktrees/removed-old-abcdef" },
    rows: [mine],
    project: PROJECT,
    mainBranch: "main",
  });
  assert.equal(decision.reuse?.path, mine.path, "the phrase's tree still places the work");
  assert.equal(decision.rule, REUSE_RULES.PHRASE);
  assert.match(decision.note, /no longer on the board or in the job store/);
});

// ---- the integration half: the REAL spawner ----------------------------------------------------------------
async function stubGateway() {
  const posts = [];
  const server = createServer((req, res) => {
    const url = String(req.url || "");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") : {};
      const json = (code, out) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(out));
      if (req.method === "GET" && url === "/v1/capabilities") {
        return json(200, { version: "stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true } });
      }
      if (req.method === "POST" && url === "/v1/runs") {
        posts.push(body);
        return json(200, { run_id: `run_${posts.length}`, session_id: String(body.session_id || "") });
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+\/events$/.test(url)) {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write(": open\n\n");
        req.on("close", () => res.end());
        return;
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) return json(200, { status: "running", output: "" });
      if (req.method === "POST") return json(200, {});
      json(404, { error: { message: "no such route" } });
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    posts,
    close: () =>
      new Promise((done) => {
        server.closeAllConnections?.();
        server.close(done);
      }),
  };
}

function repo(dir) {
  const tree = slash(path.join(dir, "demo"));
  mkdirSync(tree, { recursive: true });
  const email = ["tester", "example.invalid"].join(String.fromCharCode(64));
  const git = (...args) =>
    execFileSync("git", ["-C", tree, "-c", "user.name=Test", "-c", `user.email=${email}`, "-c", "commit.gpgsign=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  git("init", "-q", "-b", "main");
  writeFileSync(path.join(tree, "README.md"), "seed\n");
  git("add", "-A");
  git("commit", "-q", "-m", "seed");
  return { tree, git };
}

// A tree cut by hand, exactly as the panel cuts one: `<repo>/.worktrees/<slug>-<tag>` on `wtgui/<slug>-<tag>`,
// with one commit of its own that main does not have. The row is what the scanner would have written for it.
function cutTree(r, name, tag) {
  const dir = slash(path.join(r.tree, ".worktrees", `${name}-${tag}`));
  const branch = `wtgui/${name}-${tag}`;
  r.git("worktree", "add", "-q", "-b", branch, dir);
  writeFileSync(path.join(dir, "work.txt"), "work\n");
  r.git("-C", dir, "add", "-A");
  r.git("-C", dir, "commit", "-q", "-m", "the work");
  return {
    dir,
    branch,
    row: { path: dir, branch, verdict: "UNMERGED (1 commit)", ahead: 1, dirty: 0, untracked: 0, live: false, project: "demo" },
  };
}

async function panel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-spawn-reuse-"));
  const gw = await stubGateway();
  const r = repo(dir);
  const project = { name: "demo", path: r.tree, mainBranch: "main", remote: null };
  const rows = [];
  const config = { jobsFile: path.join(dir, "jobs.json"), apiServer: { url: gw.url, key: "stub" }, defaultCwd: dir };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  const spawn = createSpawn({ getConfig: () => config, getProjects: () => [project], jobs, getRows: () => rows });
  const assistant = new Assistant({
    config: { ...config, assistantFile: path.join(dir, "assistant.json") },
    jobs,
    getProjects: () => [project],
    getRows: () => rows,
    getChildren: () => ({}),
    spawner: spawn.assistantSpawnRun,
    onEvent: () => {},
    onLog: () => {},
  });
  assistant.settings.spawn = "auto";
  assistant.settings.autonomy = "auto";

  t.after(async () => {
    for (const j of jobs.jobs.values()) {
      j.ctrl?.abort();
      for (const timer of [j.timer, j.poller, j.textTimer, j.statsTimer]) {
        clearTimeout(timer);
        clearInterval(timer);
      }
    }
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    await gw.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });

  const record = (job) => jobs.jobs.get(job.id);
  // End a run in the store without pretending the gateway did: the gateway is a stub, and what the matcher reads is
  // the panel's own record. Its timers are cleared so a poll cannot put the card back to running.
  const settle = (job) => {
    const rec = record(job);
    if (!rec) return rec;
    for (const timer of [rec.timer, rec.poller, rec.textTimer, rec.statsTimer]) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    rec.status = "done";
    // THE LEDGER GOES WITH THE CARD (queue row 1265): a run that has ended holds no tree, and the panel's own
    // settle releases the entry. Without this the next cut asks a stub gateway that still answers `running` for the
    // run, and the tree is refused by name - correctly, because nothing in this harness had ended the run.
    jobs.releaseRunHold(rec.runId, "the harness settled this card");
    return rec;
  };
  const trees = () => readdirSync(path.join(r.tree, ".worktrees")).sort();
  const cardText = (job) => (record(job)?.lines || []).map((l) => String(l.text || "")).join("\n");
  return { dir, gw, r, project, rows, jobs, assistant, record, settle, trees, cardText };
}

// ---------------------------------------------------------------------------------------------
// 7. a re-issued queue row runs in the tree the row itself records
// ---------------------------------------------------------------------------------------------
test("a spawn for a re-issued row runs in the tree the row records, not in a tree its brief overlaps", async (t) => {
  const p = await panel(t);
  const mine = cutTree(p.r, "row828OnMain", "78d7f9");
  const other = cutTree(p.r, "fix-agent-card-detail", "bbb222");
  p.rows.push(mine.row, other.row);
  // The other tree is what the OLD matcher would have picked: its name is the brief's own words. It stays untouched,
  // and nothing in the brief may pull the worker into it.
  const rec = p.assistant.assistantRecord("assistant-1");
  assert.ok(rec, "the primary assistant record");
  const file = p.assistant.queuePathOf(rec);
  const added = addTask([], { title: "Unattached agents card re-expands on a hard refresh", worktree: mine.dir, project: "demo" }, { nextId: 828 });
  writeQueueFile(file, added.tasks, added.nextId);

  const job = await p.assistant.startSpawn({ taskId: 828, project: "demo", kind: "research", prompt: "Fix the admin agent card detail json in the panel" }, { source: "assistant" });
  const made = p.record(job);

  assert.equal(made.existing, true, "the run attached to a tree rather than cutting one");
  assert.equal(slash(made.cwd), mine.dir, "the tree the ROW records");
  assert.equal(slash(made.ownerPath), mine.dir);
  assert.equal(p.trees().length, 2, "no second tree was cut");
  assert.equal(slash(p.gw.posts.at(-1).cwd), mine.dir, "the worker was posted into that tree");
  assert.match(p.cardText(job), /reused the tree row #828 already had/);
  assert.ok(p.cardText(job).includes(mine.dir), "and the card names it");
  assert.equal(made.origin.reused?.path, mine.dir);
  assert.equal(made.origin.reused?.rule, "row");
});

// ---------------------------------------------------------------------------------------------
// 8. a row whose tree LANDED hands off to a fresh tree, and the phrase it was named with does not refuse it
// ---------------------------------------------------------------------------------------------
test("a row whose tree has landed cuts a fresh tree beside it, named from the row's title, not the spent phrase", async (t) => {
  const p = await panel(t);
  const title = "Carry the row further";
  // The row's tree was cut with the PHRASE the row title folds to, which is exactly what a re-issued SPAWN derives
  // when its line spells none. A second tree under that phrase is the duplication the PHRASE key exists to stop.
  const phrase = camelPhrase(title);
  const mine = cutTree(p.r, phrase, "78d7f9");
  p.r.git("-C", p.r.tree, "merge", "-q", "--no-ff", mine.branch, "-m", "the tree landed");
  p.rows.push({ ...mine.row, verdict: "MERGED (1 commit)", ahead: 0 });

  const file = p.assistant.queuePathOf(p.assistant.assistantRecord("assistant-1"));
  const added = addTask([], { title, worktree: mine.dir, project: "demo" }, { nextId: 935 });
  writeQueueFile(file, added.tasks, added.nextId);

  const job = await p.assistant.startSpawn({ taskId: 935, project: "demo", kind: "research", prompt: "the follow-up on a landed tree" }, { source: "assistant" });
  const made = p.record(job);

  assert.equal(made.existing, false, "the row hands off to a fresh tree: no refusal, no queue edit");
  const fresh = path.basename(slash(made.worktreePath));
  assert.match(fresh, new RegExp(`^${treeSlug(title)}-[0-9a-f]{6}$`), "the fresh tree is named from the row's title, not the spent phrase");
  assert.equal(fresh.startsWith(`${phrase}-`), false, "the phrase still names exactly one tree");
  assert.equal(p.trees().length, 2, "the landed tree stays, and one fresh tree joins it");
  assert.match(p.cardText(job), /cannot take the job/, "the card says the row's tree was left");
  assert.match(p.cardText(job), /has landed/);
  assert.match(p.cardText(job), /named from the row's own title/);
  assert.equal(made.origin.reused, undefined, "nothing was reused, and the card does not claim a reuse");
});

// ---------------------------------------------------------------------------------------------
// 9. a row whose recorded tree HOLDS NOTHING is cut FRESH by a plain line (queue row 1817)
// ---------------------------------------------------------------------------------------------
test("a plain line for a row whose tree holds nothing cuts a fresh tree, names it, and leaves the empty one alone", async (t) => {
  const p = await panel(t);
  // A tree the row records, cut from main and holding NOTHING: the shape the measured defect refused twice.
  const emptyDir = slash(path.join(p.r.tree, ".worktrees", "row828OnMain-78d7f9"));
  const emptyBranch = "wtgui/row828OnMain-78d7f9";
  p.r.git("worktree", "add", "-q", "-b", emptyBranch, emptyDir);
  p.rows.push({ path: emptyDir, branch: emptyBranch, verdict: "NO COMMITS", ahead: 0, dirty: 0, untracked: 0, live: false, project: "demo" });

  const file = p.assistant.queuePathOf(p.assistant.assistantRecord("assistant-1"));
  const added = addTask([], { title: "the row the panel would not reuse", worktree: emptyDir, project: "demo" }, { nextId: 1817 });
  writeQueueFile(file, added.tasks, added.nextId);

  // The plain line: a row, a phrase, and no IN. This is the line the panel's own grammar prints.
  const job = await p.assistant.startSpawn({ taskId: 1817, project: "demo", kind: "research", phrase: "turnFoldGate", prompt: "Read the gate and rebuild the fold" }, { source: "assistant" });
  const made = p.record(job);

  assert.equal(made.existing, false, "the row's recorded tree is ABSENT to this cut: a fresh tree, not a run in it");
  const fresh = path.basename(slash(made.worktreePath));
  assert.match(fresh, /^turnFoldGate-[0-9a-f]{6}$/, "the fresh tree is named with the phrase the line spelled");
  assert.notEqual(slash(made.worktreePath), emptyDir);
  assert.equal(p.trees().includes(path.basename(emptyDir)), true, "the empty tree is left where it is");
  assert.equal(p.trees().length, 2, "one fresh tree beside it, and nothing reused");
  assert.match(p.cardText(job), /cannot take the job/, "the card says the recorded tree was left");
  assert.match(p.cardText(job), /it holds no commit of its own and nothing uncommitted, so this is a FIRST cut rather than a re-issue/);
  assert.match(p.cardText(job), /a fresh tree is cut beside it/);
  assert.equal(made.origin.reused, undefined, "nothing was reused, and the card does not claim a reuse");

  // THE ROW MOVED WITH THE CUT, which is what makes the next line for it an ordinary re-issue: it now records the
  // fresh tree, and the empty one is no longer the row's tree at all.
  const rowNow = p.assistant.queueView("assistant-1").tasks.find((x) => Number(x.id) === 1817);
  assert.equal(slash(rowNow.worktree), slash(made.worktreePath), "the row records the tree its run stands in");

  // A TREE THAT HOLDS COMMITS IS STILL THE RE-ISSUE (the contrast the brief asks for): a run's work in that tree makes
  // the next plain line for the row REUSE it, with no third tree cut - exactly what the row preference did before.
  const freshTree = slash(made.worktreePath);
  writeFileSync(path.join(freshTree, "work.txt"), "work\n");
  p.r.git("-C", freshTree, "add", "-A");
  p.r.git("-C", freshTree, "commit", "-q", "-m", "the work");
  p.settle(job);
  p.rows.push({ path: freshTree, branch: made.branch, verdict: "UNMERGED (1 commit)", ahead: 1, dirty: 0, untracked: 0, live: false, project: "demo" });
  const again = await p.assistant.startSpawn({ taskId: 1817, project: "demo", kind: "research", prompt: "continue the work that tree now holds" }, { source: "assistant" });
  const second = p.record(again);
  assert.equal(second.existing, true, "a tree that HOLDS COMMITS is a re-issue into that tree, as before");
  assert.equal(slash(second.cwd), freshTree, "the run went back into the tree that carries the work");
  assert.equal(p.trees().length, 2, "no third tree was cut");
  assert.match(p.cardText(again), /reused the tree row #1817 already had/);
});

// ---------------------------------------------------------------------------------------------
// 10. a phrase whose tree is only in the store reuses it (no board row yet)
// ---------------------------------------------------------------------------------------------
test("a SPAWN AS phrase reuses the tree the store shows under its own name, before the scan sees it", async (t) => {
  const p = await panel(t);
  const first = await p.assistant.startSpawn({ project: "demo", kind: "research", prompt: "Cut the phrase tree", phrase: "spawnPhraseCut" }, { source: "assistant" });
  const cut = p.record(first);
  const tree = slash(cut.worktreePath);
  assert.match(path.basename(tree), /^spawnPhraseCut-[0-9a-f]{6}$/, "the first cut is named by the phrase");

  // The run is over; the store still shows the tree, and the board has no row for it yet.
  p.settle(first);
  assert.equal(p.rows.length, 0, "no scanned row names the tree");

  const second = await p.assistant.startSpawn({ project: "demo", kind: "research", prompt: "The same phrase, a second dispatch", phrase: "spawnPhraseCut" }, { source: "assistant" });
  const made = p.record(second);

  assert.equal(made.existing, true, "the phrase's own tree was reused");
  assert.equal(slash(made.cwd), tree);
  assert.equal(p.trees().length, 1, "no second tree was cut");
  assert.match(p.cardText(second), /reused the tree the phrase `spawnPhraseCut` already names/);
  assert.ok(p.cardText(second).includes(tree));
  assert.equal(made.origin.reused?.path, tree);
  assert.equal(made.origin.reused?.rule, "phrase");
});

// ---------------------------------------------------------------------------------------------
// 10. a phrase that names nothing cuts one, under the phrase
// ---------------------------------------------------------------------------------------------
test("a SPAWN AS phrase that names no tree cuts one, named by the phrase", async (t) => {
  const p = await panel(t);
  const job = await p.assistant.startSpawn({ project: "demo", kind: "research", prompt: "A brand new phrase", phrase: "spawnPhraseCut" }, { source: "assistant" });
  const rec = p.record(job);
  assert.equal(rec.existing, false);
  assert.match(path.basename(slash(rec.worktreePath)), /^spawnPhraseCut-[0-9a-f]{6}$/);
  assert.equal(p.trees().length, 1);
  assert.doesNotMatch(p.cardText(job), /reused the tree/, "nothing was reused");
});

// ---------------------------------------------------------------------------------------------
// 11. a fresh tree is named after the task's title, in whole words
// ---------------------------------------------------------------------------------------------
test("a tree is named by the row's title, and the prompt's first sentence names nothing", async (t) => {
  const p = await panel(t);
  const a = await p.jobs.makeWorktree(p.r.tree, "Convert built-in ladder pipelines to PDL. Then convert the rest of the ladders.", { statedKind: "research" });
  const b = await p.jobs.makeWorktree(p.r.tree, "Convert all seven built-in ladder pipelines to PDL", { statedKind: "research" });
  const dirOf = (made) => path.basename(made.path).replace(/-[0-9a-f]{6}$/, "");

  assert.equal(dirOf(a), "agent", "a cut with no row title does not take the brief's words");
  assert.equal(dirOf(b), "agent", "and neither does a longer one: the brief names nothing");

  const made = await p.jobs.makeWorktree(p.r.tree, "the rendered stage prompt, which is boilerplate", { title: "Port the flavour roster", statedKind: "research" });
  assert.equal(path.basename(made.path).replace(/-[0-9a-f]{6}$/, ""), "port-the-flavour-roster");
  assert.equal(made.branch, `wtgui/${path.basename(made.path)}`);
});

test("rowTitle reads the row and the tree slug keeps whole words", () => {
  assert.equal(rowTitle({ title: "  Port the flavour roster  " }), "Port the flavour roster");
  assert.equal(rowTitle(null), "");
  assert.equal(rowTitle({ title: "", prompt: "Do not remove the choices" }), "", "the brief is not a title");
  assert.equal(treeSlug("Convert built-in ladder pipelines to PDL"), "convert-built-in-ladder-pipelines-to-pdl");
  assert.equal(treeSlug(""), "agent");
});
