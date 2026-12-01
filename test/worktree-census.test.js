// THE WORKTREE CENSUS: one row per tree, the five facts the reader asked for, and no writing.
//
// The census exists because the reader's rule 4 is about BRANCHES, not trees: a landing leaves every implementation
// branch contained in its parent turnover branch, and the tree is kept afterwards so the board's tree count can be
// judged. So the fixture below deliberately ends with a MERGED child whose tree still stands, and the test asserts
// both halves in one row: `merged: true` beside a tree that is still on disk.
//
// Throwaway repositories under the OS temp dir; nothing here touches this checkout, the panel or its state.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { rollUp } from "../lib/steward.js";
import { census, censusHtml, censusText, formatAge, parentsFromBooks } from "../lib/worktree-census.js";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

const slash = (p) => String(p).replace(/\\/g, "/");
const TURNOVER = "20261201_0140_TASK-853_censusLayers";

const roots = [];
function scratch(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wtgui-census-${prefix}-`));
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

function cutTree(repo, branch, startRef = "main") {
  const wt = slash(path.join(repo, ".worktrees", branch.replace(/[^A-Za-z0-9._-]+/g, "-")));
  git(repo, "worktree", "add", "-q", "-b", branch, wt, startRef);
  return wt;
}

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

const parent = (branch) => ({ parent: branch, parentSource: "cut", why: `recorded at the cut (${branch})`, kind: null });

test("the census reports branch, parent, merge state, last commit and idle age for every tree, and writes nothing", async () => {
  const repo = makeRepo(scratch("rows"), "epsilon");
  const turnoverTree = cutTree(repo, TURNOVER);
  commit(turnoverTree, "turn.txt", "turnover\n", "turnover: its own commit");
  const childA = cutTree(repo, "wtgui/child-a-aaaa11", TURNOVER);
  const childB = cutTree(repo, "wtgui/child-b-bbbb22", TURNOVER);
  commit(childA, "a.txt", "child a work\n", "child a: its own commit");
  commit(childB, "b.txt", "child b work\n", "child b: its own commit");
  // Child B lands: its branch joins the turnover branch, and its tree stays where it is.
  const landed = await rollUp({ repoDir: repo, parentBranch: TURNOVER, parentWorktree: turnoverTree, childBranch: "wtgui/child-b-bbbb22", mainBranch: "main" });
  assert.equal(landed.ok, true, landed.error);
  assert.equal(existsSync(childB), true, "the landing keeps the child's tree");

  const parents = new Map([
    [TURNOVER, parent("main")],
    ["wtgui/child-a-aaaa11", parent(TURNOVER)],
    ["wtgui/child-b-bbbb22", parent(TURNOVER)],
  ]);
  const before = worktreesOf(repo).length;
  const out = await census({ repoDir: repo, project: "epsilon", mainBranch: "main", parents });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.counts.trees, before, "one row per worktree, none hidden");
  assert.equal(out.counts.trees, 4, "the fixture is the checkout, the turnover tree and its two children");

  const row = (branch) => out.trees.find((r) => r.branch === branch);
  const a = row("wtgui/child-a-aaaa11");
  const b = row("wtgui/child-b-bbbb22");
  const turn = row(TURNOVER);
  const main = row("main");
  for (const [name, entry] of [["main", main], ["turnover", turn], ["child a", a], ["child b", b]]) {
    assert.ok(entry, `${name} has a row`);
    assert.ok(entry.lastCommit, `${name} carries its last commit date`);
    assert.notEqual(entry.idleAge, "-", `${name} carries an idle age`);
    assert.ok(entry.idleMs >= 0, `${name}'s idle age is measured from its last commit`);
    assert.ok(!slash(entry.display).includes(slash(repo)), `${name}'s display path is relative to the repository root`);
  }
  assert.equal(main.parent, null);
  assert.equal(main.merged, null, "the checkout is the main branch: there is no parent to be merged into");
  assert.equal(turn.parent, "main");
  assert.equal(turn.merged, false, "the turnover branch has a commit main does not have yet");
  assert.equal(a.merged, false, "child a has not landed");
  assert.equal(a.ahead, 1);
  assert.equal(b.merged, true, "child b's tip is contained in the turnover branch");
  assert.equal(b.ahead, 0);
  assert.ok(existsSync(childB), "child b's tree is still on disk after its landing");
  assert.ok(existsSync(childA), "child a's tree is untouched");
  assert.equal(worktreesOf(repo).length, before, "the census removed nothing");

  // The same answer in prose and in a page: the reader can run it and read it.
  const text = censusText(out);
  assert.match(text, /^\| tree \| branch \| kind \| parent \| merged into parent \| last commit \| idle \|$/m);
  assert.match(text, /wtgui\/child-b-bbbb22/);
  assert.match(text, /trees: 4 - 1 merged into their parent, 2 not merged, 1 never asked/);
  const html = censusHtml(out, { title: "Census fixture", version: "9.9.9", baseSha: "0123456789ab", branch: "census-fixture" });
  assert.match(html, /<title>Census fixture<\/title>/);
  assert.match(html, /wtgui\/child-b-bbbb22/);
  assert.match(html, /merged into parent/);
  assert.match(html, /version 9\.9\.9/);
  assert.ok(!html.includes(slash(repo)), "the page names no folder on the machine that wrote it");
});

test("parents come from the cut book first, then the parent book, and a guess is never shown as a cut", () => {
  const cutBook = {
    "tag:aaaaaa": { parent: "dmr-9-turnover", branch: "wtgui/child-cut", tree: ".worktrees/child-cut", kind: "implementation" },
    "tag:bbbbbb": { parent: "dmr-9-turnover", branch: "wtgui/child-guessed", tree: ".worktrees/child-guessed", kind: "implementation" },
  };
  const parentBook = {
    records: [
      { project: "p", branch: "wtgui/child-cut", parent: "somewhere-else", parentSource: "backfilled" },
      { project: "p", branch: "wtgui/child-booked", parent: "dmr-9-turnover", parentSource: "cut" },
      { project: "p", branch: "wtgui/child-unknown", parent: null, parentSource: "unknown", why: "ambiguous: two parents" },
      { project: "other", branch: "wtgui/other-project", parent: "not-mine", parentSource: "cut" },
    ],
  };
  const map = parentsFromBooks({ cutBook, parentBook, project: "p" });
  assert.equal(map.get("wtgui/child-cut").parent, "dmr-9-turnover", "the cut book wins over a guess");
  assert.equal(map.get("wtgui/child-cut").parentSource, "cut");
  assert.equal(map.get("wtgui/child-guessed").kind, "implementation");
  assert.equal(map.get("wtgui/child-booked").parent, "dmr-9-turnover", "the parent book's exact answer is used");
  assert.equal(map.get("wtgui/child-unknown").parent, null, "an unknown row keeps its reason, not a made-up parent");
  assert.match(map.get("wtgui/child-unknown").why, /ambiguous/);
  assert.equal(map.get("wtgui/other-project"), undefined, "another project's records are not this project's parents");
});

test("formatAge is one short age, and a missing date is a dash", () => {
  assert.equal(formatAge(null), "-");
  assert.equal(formatAge(undefined), "-");
  assert.equal(formatAge(9_000), "9s");
  assert.equal(formatAge(42 * 60_000), "42m");
  assert.equal(formatAge(7 * 3_600_000 + 12 * 60_000), "7h 12m");
  assert.equal(formatAge(3 * 86_400_000 + 4 * 3_600_000), "3d 4h");
});
