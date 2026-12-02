// THE FIVE RULES THAT MAKE STACKED WORKTREES IMPOSSIBLE.
//
// Queue row 853, written after the probe campaign failed (rows 841, 848, 849, 850): one campaign put a child in
// kafka-topic-workspace and another in python-ruleset, two repos for one piece of work, and a child was cut from a
// tree rather than from the feature's turnover branch. The reader's promise is a regression suite that runs in CI and
// refuses those shapes before the board lives through them again.
//
// Each test pins ONE rule against the REAL function the panel uses for that act, in a real repository:
//
//   1. lib/child-worktree.js `cutChildWorktree` - the cut the row's plus button makes.
//   2. lib/jobs.js `cutTurnoverTreeFor` - the one cut that puts a tree on a turnover branch.
//   3. lib/steward.js `rollUp` / `rollGate` - the merge a roll-up runs inside the parent's worktree.
//   4. lib/steward.js `rollUp` - the landing: every child branch's tip is contained in the parent, and the child's
//      tree is KEPT (the reader's rule 4 is about branches, never about deleting trees).
//   5. lib/features/spawn.js `assistantSpawnRun` + lib/jobs.js `makeWorktree` - the SPAWN cut that must not move one
//      campaign into a second project.
//
// THESE TESTS ARE EXPECTED TO BE RED AGAINST THE CODE THEY WERE WRITTEN ON. The row asks for the rule to be proved
// absent first; a test that passes here without a code change is reported as already enforced, never weakened to fit
// what the code happens to do. A red test names the function that should have refused it.
//
// Throwaway repos under the OS temp dir; nothing here touches this checkout or the panel's own state.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { cutChildWorktree } from "../lib/child-worktree.js";
import { createSpawn } from "../lib/features/spawn.js";
import { ParentBook } from "../lib/parents.js";
import { planTurnoverCut, turnoverBranchForKey } from "../lib/project-turnover.js";
import { rollUp } from "../lib/steward.js";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

const slash = (p) => String(p).replace(/\\/g, "/");
const TURNOVER = "20261201_0140_TASK-853_worktreeLayers";

const roots = [];
function scratch(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wtgui-layers-${prefix}-`));
  roots.push(dir);
  return dir;
}
test.after(() => {
  for (const dir of roots) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* a locked worktree left on disk is the OS's problem, not the suite's */
    }
  }
});

function commit(repo, file, text, message) {
  writeFileSync(path.join(repo, file), text);
  git(repo, "add", file);
  git(repo, "commit", "-q", "-m", message);
}

function makeRepo(root, name) {
  const repo = path.join(root, name);
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  configureRepo(repo);
  commit(repo, "base.txt", "base\n", "main: base");
  return slash(repo);
}

// `git worktree add -b <branch> <path> <startRef>`, the shape every panel cut uses.
function cutTree(repo, branch, startRef = "main") {
  const wt = slash(path.join(repo, ".worktrees", branch.replace(/[^A-Za-z0-9._-]+/g, "-")));
  git(repo, "worktree", "add", "-q", "-b", branch, wt, startRef);
  return wt;
}

// The repository's worktrees as git itself lists them: the count the row asks about, and which branch each holds.
function worktreesOf(repo) {
  const out = [];
  let cur = null;
  for (const line of git(repo, "worktree", "list", "--porcelain").split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      cur = { path: line.slice("worktree ".length).trim(), branch: null };
      out.push(cur);
    } else if (cur && line.startsWith("branch ")) {
      cur.branch = line.slice("branch ".length).trim().replace(/^refs\/heads\//, "");
    }
  }
  return out;
}

const countWorktrees = (repo) => worktreesOf(repo).length;
const treesOn = (repo, branch) => worktreesOf(repo).filter((t) => t.branch === branch);

// ---- 1: a child is cut from a turnover branch, never from another child -----------------------------------------

test("rule 1: a child tree refuses another child tree as its parent and cuts only from a turnover branch", async () => {
  const repo = makeRepo(scratch("one"), "alpha");
  const turnoverTree = cutTree(repo, TURNOVER);
  const child = cutTree(repo, "wtgui/child-a-aaaa11", TURNOVER);
  const sibling = cutTree(repo, "feature/not-a-turnover", "main");
  assert.equal(existsSync(turnoverTree), true);
  assert.equal(existsSync(child), true);
  assert.equal(existsSync(sibling), true);

  // (a) the grandchild: a child cut from another child's branch.
  const grandchild = await cutChildWorktree({ repoDir: repo, parentBranch: "wtgui/child-a-aaaa11", tag: "bbbb22" });
  // (b) a parent that is not a turnover branch at all.
  const plain = await cutChildWorktree({ repoDir: repo, parentBranch: "feature/not-a-turnover", tag: "cccc33" });
  // (c) the allowed half: the feature's turnover branch IS the parent a child may have.
  const allowed = await cutChildWorktree({ repoDir: repo, parentBranch: TURNOVER, tag: "dddd44" });

  const findings = [];
  if (grandchild.ok !== false) findings.push(`cutChildWorktree cut wtgui/child-a-aaaa11 -> ${grandchild.branch} instead of refusing a child of a child`);
  else if (!/child|turnover/i.test(String(grandchild.error))) findings.push(`the child-of-a-child refusal does not name the rule: ${grandchild.error}`);
  if (plain.ok !== false) findings.push(`cutChildWorktree cut feature/not-a-turnover -> ${plain.branch} instead of refusing a non-turnover parent`);
  else if (!/turnover/i.test(String(plain.error))) findings.push(`the non-turnover refusal does not name the turnover rule: ${plain.error}`);
  if (allowed.ok !== true) findings.push(`cutChildWorktree refused the turnover branch itself: ${allowed.error}`);
  assert.deepEqual(findings, [], `rule 1 is not enforced by lib/child-worktree.js cutChildWorktree:\n- ${findings.join("\n- ")}`);
});

// ---- 2: one turnover branch, one worktree ------------------------------------------------------------------------

test("rule 2: a turnover branch has exactly one worktree and a second cut names the existing one", async () => {
  const repo = makeRepo(scratch("two"), "beta");
  const jobs = new Jobs({ config: { jobsFile: path.join(scratch("two-jobs"), "jobs.json") } });

  const first = await jobs.cutTurnoverTreeFor({ repoDir: repo, project: "beta", branch: TURNOVER, base: "main", key: "task 853" });
  assert.equal(first.ok, true, first.error);
  assert.equal(first.reused, false, "the first cut makes the container");
  assert.equal(existsSync(first.path), true);

  const second = await jobs.cutTurnoverTreeFor({ repoDir: repo, project: "beta", branch: TURNOVER, base: "main", key: "task 853" });
  const findings = [];
  if (second.ok !== true) findings.push(`the second cut failed instead of naming the existing tree: ${second.error}`);
  if (second.path !== first.path) findings.push(`the second cut named ${second.path}, not the existing ${first.path}`);
  if (second.reused !== true) findings.push("the second cut did not report reused: true");
  const holders = treesOn(repo, TURNOVER);
  if (holders.length !== 1) findings.push(`${holders.length} worktrees stand on ${TURNOVER} instead of exactly one`);
  if (holders.length === 1 && holders[0].path !== first.path) findings.push(`the one worktree on ${TURNOVER} is ${holders[0].path}, not ${first.path}`);
  assert.deepEqual(findings, [], `rule 2 is not enforced by lib/jobs.js cutTurnoverTreeFor:\n- ${findings.join("\n- ")}`);
});

// ---- 3: a merge into a turnover branch happens only in the turnover tree ------------------------------------------

test("rule 3: a merge into a turnover branch is refused outside the turnover tree, with a named reason", async () => {
  const repo = makeRepo(scratch("three"), "gamma");
  const turnoverTree = cutTree(repo, TURNOVER);
  const childA = cutTree(repo, "wtgui/child-a-aaaa11", TURNOVER);
  const childB = cutTree(repo, "wtgui/child-b-bbbb22", TURNOVER);
  commit(childB, "b.txt", "child b work\n", "child b: its own commit");

  const before = git(turnoverTree, "rev-parse", "HEAD");
  const wrongTree = await rollUp({
    repoDir: repo,
    parentBranch: TURNOVER,
    parentWorktree: childA,
    childBranch: "wtgui/child-b-bbbb22",
    mainBranch: "main",
  });

  const findings = [];
  if (wrongTree.ok !== false) findings.push(`rollUp merged in ${childA} instead of refusing a merge attempted outside the turnover tree`);
  else {
    if (!String(wrongTree.error || "").includes(TURNOVER)) findings.push(`the refusal does not name the turnover branch ${TURNOVER}: ${wrongTree.error}`);
    if (!String(wrongTree.error || "").includes(childA)) findings.push(`the refusal does not name the tree it refused: ${wrongTree.error}`);
  }
  if (git(turnoverTree, "rev-parse", "HEAD") !== before) findings.push("the turnover branch moved even though the merge was attempted in a child tree");

  // The allowed half: the same merge, named in the tree that actually stands on the turnover branch, lands.
  const rightTree = await rollUp({
    repoDir: repo,
    parentBranch: TURNOVER,
    parentWorktree: turnoverTree,
    childBranch: "wtgui/child-b-bbbb22",
    mainBranch: "main",
  });
  if (rightTree.ok !== true) findings.push(`rollUp refused the turnover tree itself: ${rightTree.error}`);
  else if (git(turnoverTree, "rev-parse", "HEAD") !== git(repo, "rev-parse", "wtgui/child-b-bbbb22")) findings.push("the merge in the turnover tree did not fast-forward onto the child's tip");

  assert.deepEqual(findings, [], `rule 3 is not enforced by lib/steward.js rollUp/rollGate:\n- ${findings.join("\n- ")}`);
});

// ---- 4: a landing merges the branch and keeps the tree -------------------------------------------------------------
//
// THE READER RULED THE TREE DROP IS NOT THE RULE. His definition, given when this test was re-pointed: a landing
// leaves no implementation-kind BRANCH unmerged into the parent turnover branch; it never requires the child tree to
// be deleted, because he wants the trees kept after use so he can tell whether the board creates too many of them.
// The count is REPORTED below, not required to fall - a failing assertion on it would re-decide a rule the reader has
// already decided. What is asserted is containment: every child branch's tip is in the parent, and each landing says
// the tree was kept, with its path.

test("rule 4: a landing contains every child branch in the parent and keeps the trees", async (t) => {
  const repo = makeRepo(scratch("four"), "delta");
  const turnoverTree = cutTree(repo, TURNOVER);
  const childA = cutTree(repo, "wtgui/child-a-aaaa11", TURNOVER);
  const childB = cutTree(repo, "wtgui/child-b-bbbb22", TURNOVER);
  commit(childA, "a.txt", "child a work\n", "child a: its own commit");
  commit(childB, "b.txt", "child b work\n", "child b: its own commit");

  const before = countWorktrees(repo);
  assert.equal(before, 4, "the fixture is the checkout, the turnover tree and its two children");
  const one = await rollUp({ repoDir: repo, parentBranch: TURNOVER, parentWorktree: turnoverTree, childBranch: "wtgui/child-a-aaaa11", mainBranch: "main" });
  const two = await rollUp({ repoDir: repo, parentBranch: TURNOVER, parentWorktree: turnoverTree, childBranch: "wtgui/child-b-bbbb22", mainBranch: "main" });
  assert.equal(one.ok, true, one.error);
  assert.equal(two.ok, true, two.error);

  const after = countWorktrees(repo);
  t.diagnostic(`rule 4: ${before} tree(s) before the two landings, ${after} after - reported, not required to drop (the reader ruled the drop is not the rule)`);
  const findings = [];
  // The landing result states the tree was kept, and names the tree that carried the branch.
  const kept = [
    ["wtgui/child-a-aaaa11", childA, one],
    ["wtgui/child-b-bbbb22", childB, two],
  ];
  for (const [branch, treePath, result] of kept) {
    if (result.treeKept !== true) findings.push(`the landing of ${branch} did not report treeKept: true`);
    if (slash(result.childWorktree) !== slash(treePath)) findings.push(`the landing of ${branch} named childWorktree ${result.childWorktree}, not ${treePath}`);
    if (result.treeRemoved !== undefined) findings.push(`the landing of ${branch} still carries treeRemoved; the landing path must not remove a tree`);
    if (!existsSync(treePath)) findings.push(`${treePath} was removed by the landing of ${branch}; the reader keeps the trees after use`);
  }
  // Every child branch's tip must now be contained in the parent branch. That is the reader's rule 4.
  const landed = git(turnoverTree, "rev-parse", "HEAD");
  for (const branch of ["wtgui/child-a-aaaa11", "wtgui/child-b-bbbb22"]) {
    try {
      git(turnoverTree, "merge-base", "--is-ancestor", branch, landed);
    } catch {
      findings.push(`${branch}'s tip is not contained in ${TURNOVER}, so the landing left an implementation branch unmerged`);
    }
  }
  // The count is REPORTED, not asserted: the reader's rule is containment, and a failing assertion on the count would
  // re-decide the drop question he already answered. The trees' own existence below is what pins "no deletion".
  assert.deepEqual(findings, [], `rule 4 is not enforced by lib/steward.js rollUp (a landing must merge every child branch into the parent and keep the tree):\n- ${findings.join("\n- ")}`);
});

// ---- 5: one campaign, one project ---------------------------------------------------------------------------------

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
        return json(200, { version: "stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true } });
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
  server.keepAliveTimeout = 0;
  server.headersTimeout = 0;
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

test("rule 5: a campaign cannot span two projects and a cut that would is refused by name", async (t) => {
  const root = scratch("five");
  const gateway = await stubGateway();
  const alpha = makeRepo(root, "alpha");
  const beta = makeRepo(root, "beta");
  const projects = [
    { name: "alpha", path: alpha, mainBranch: "main", remote: null, turnoverPolicy: "free" },
    { name: "beta", path: beta, mainBranch: "main", remote: null, turnoverPolicy: "free" },
  ];
  const projectFor = (name) => projects.find((p) => p.name === name) || null;
  const config = {
    jobsFile: path.join(root, "logs", "jobs.json"),
    apiServer: { url: gateway.url, key: "stub" },
    defaultCwd: root,
  };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  jobs.parents = new ParentBook({ file: path.join(root, "logs", "parents.json"), onLog: () => {} });
  // The two lookups server.js injects, wired to the same project records the spawner reads.
  jobs.turnoverBranchFor = (name, key = "") => turnoverBranchForKey(projectFor(name), key);
  jobs.turnoverCutFor = (name, key = "", opts = {}) =>
    planTurnoverCut({ project: projectFor(name), key, name: opts.name || "", landing: opts.landing === true });
  // The real writer files the branch under its key on the project record, which is what a later cut for that key
  // reads. Doing it here keeps the second project's cut honest: even with alpha's key on disk, beta is not refused.
  jobs.rememberTurnoverFor = async (name, branch = "", key = "") => {
    const project = projectFor(name);
    if (!project || !branch) return { ok: false, error: "no project or branch" };
    project.turnoverBranches = [...(project.turnoverBranches || []), key ? { branch, key } : { branch }];
    return { ok: true };
  };
  const spawner = createSpawn({
    getConfig: () => config,
    getProjects: () => projects,
    jobs,
    getRows: () => [],
  }).assistantSpawnRun;

  t.after(async () => {
    for (const j of jobs.jobs.values()) {
      j.ctrl?.abort();
      for (const timer of [j.timer, j.poller, j.textTimer, j.statsTimer]) {
        clearTimeout(timer);
        clearInterval(timer);
      }
    }
    await gateway.close();
  });

  const CAMPAIGN = "campaign probeCampaign";
  const brief = "Add probe/wordcount.py with count_words and count_lines, and commit it on your own branch.";
  const first = await spawner({ project: "alpha", prompt: brief, turnoverKey: CAMPAIGN, kind: "turnover" });
  assert.ok(first?.id, "the first cut made a job in alpha");

  let second = null;
  let secondError = null;
  try {
    second = await spawner({ project: "beta", prompt: brief, turnoverKey: CAMPAIGN, kind: "turnover" });
  } catch (e) {
    secondError = e;
  }

  const findings = [];
  if (second) findings.push(`the same campaign cut a second job (${second.id}) in beta instead of refusing the project span`);
  if (secondError && !/campaign|probeCampaign|alpha/i.test(String(secondError.message || ""))) {
    findings.push(`the refusal does not name the campaign or the project that owns it: ${secondError.message}`);
  }
  if (!secondError && !second) findings.push("the cut neither refused nor made a job");
  const alphaTrees = existsSync(path.join(alpha, ".worktrees")) ? readdirSync(path.join(alpha, ".worktrees")) : [];
  const betaTrees = existsSync(path.join(beta, ".worktrees")) ? readdirSync(path.join(beta, ".worktrees")) : [];
  if (!alphaTrees.length) findings.push("alpha has no campaign trees, so the first cut is not the fixture this test assumes");
  if (betaTrees.length) findings.push(`beta holds ${betaTrees.length} campaign tree(s) (${betaTrees.join(", ")}); one campaign must not span two projects`);
  assert.deepEqual(
    findings,
    [],
    `rule 5 is not enforced by lib/features/spawn.js assistantSpawnRun / lib/jobs.js makeWorktree (nothing checks the turnover key across the project registry):\n- ${findings.join("\n- ")}`,
  );
});
