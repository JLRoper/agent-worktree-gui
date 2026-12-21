// A TREE WHOSE OWN KEYS DID NOT MOVE IS NOT RE-SCANNED (queue row 1345).
//
// The full pass re-read every row every cadence, and a read is at least one `git status` process per tree (tens of
// milliseconds on this host, and the panel's loop pays to start it). A tree nobody touched answers the same facts
// every time, so the pass should be able to tell "unchanged" from the tree's own state without a process:
//
//   the HEAD ref   which ref the tree is on, and the sha it points at
//   the mtime      the git index (git's own record of the working tree) and the tree's own directory
//
// Two halves are tested here. The KEY (lib/tree-stamp.js) is read from the filesystem alone and must move exactly
// when a read would answer differently. The SEAM (Scheduler.readRow) must skip the scan when the key matches what
// the row was read at, and must NOT skip when the row is live, dirty, stale, or when a route asked for the read.
//
// Real git on a real temp repository: this is a fact about the filesystem, so a stub would prove nothing.
import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../lib/store.js";
import { Scheduler } from "../lib/scheduler.js";
import { TREE_STAMP_HOLD_MS, stampReuse, treeStamp } from "../lib/tree-stamp.js";

const git = (cwd, args) =>
  execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
  }).trim();

// One repository with a commit on main and one linked worktree, so the stamp is read from the shape the panel reads
// on the fleet: a linked tree has a `.git` FILE, its own git dir under the common dir, and a `commondir` pointer.
function fleet() {
  const root = mkdtempSync(path.join(os.tmpdir(), "wag-tree-stamp-"));
  const repo = path.join(root, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo], { stdio: "ignore" });
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  git(repo, ["add", "a.txt"]);
  git(repo, ["commit", "-q", "-m", "first"]);
  const tree = path.join(repo, ".worktrees", "tree-a");
  git(repo, ["worktree", "add", "-q", "-b", "work", tree]);
  return { root, repo, tree, clean: () => rmSync(root, { recursive: true, force: true }) };
}

test("the stamp of a quiet tree is the same twice, and a new commit moves it", () => {
  const f = fleet();
  try {
    const first = treeStamp(f.tree);
    assert.ok(first && first.key, "a linked worktree has a stamp");
    assert.equal(treeStamp(f.tree).key, first.key, "nothing happened, so the key did not move");
    assert.ok(first.key.startsWith("h:"), "the key names the HEAD ref first");
    writeFileSync(path.join(f.tree, "b.txt"), "two\n");
    git(f.tree, ["add", "b.txt"]);
    git(f.tree, ["commit", "-q", "-m", "second"]);
    const after = treeStamp(f.tree);
    assert.notEqual(after.key, first.key, "a commit moves the HEAD ref, so the key moves");
    assert.notEqual(after.head, first.head, "the sha the row carries changed with it");
  } finally {
    f.clean();
  }
});

test("a staged change and a branch switch move the stamp", () => {
  const f = fleet();
  try {
    const base = treeStamp(f.tree).key;
    writeFileSync(path.join(f.tree, "a.txt"), "edited\n");
    git(f.tree, ["add", "a.txt"]);
    const staged = treeStamp(f.tree).key;
    assert.notEqual(staged, base, "the index moved (git add writes it), so the key moves");
    git(f.tree, ["checkout", "-q", "-b", "other"]);
    assert.notEqual(treeStamp(f.tree).key, staged, "another branch is another HEAD ref");
  } finally {
    f.clean();
  }
});

test("a path that is not a tree of its own answers no stamp at all", () => {
  const f = fleet();
  try {
    assert.equal(treeStamp(path.join(f.root, "nope")), null, "a missing directory has no stamp");
    assert.equal(treeStamp(f.root), null, "a plain directory has no stamp either");
  } finally {
    f.clean();
  }
});

test("the reuse decision refuses every row a skip could make wrong", () => {
  const stamp = { key: "h:x=1|i:1:1|d:1", head: "1".repeat(40), ref: "refs/heads/x" };
  const prev = {
    gitStamp: stamp.key,
    gitReadAt: new Date(1_000_000).toISOString(),
    dirty: 0,
    untracked: 0,
    live: false,
    verdict: "MERGED",
  };
  const now = 1_000_000 + 1000;
  assert.equal(stampReuse(prev, stamp, { now }).reuse, true, "a clean, idle, unchanged row is reused");
  assert.equal(stampReuse(prev, null, { now }).reuse, false, "no stamp is no answer: a failed read is scanned");
  assert.equal(stampReuse(prev, { key: "h:y=2|i:1:1|d:1" }, { now }).reuse, false, "a moved key is scanned");
  assert.equal(stampReuse({ ...prev, dirty: 2 }, stamp, { now }).reuse, false, "a dirty tree is being written");
  assert.equal(stampReuse({ ...prev, untracked: 1 }, stamp, { now }).reuse, false, "an untracked file is a write too");
  assert.equal(stampReuse({ ...prev, live: true }, stamp, { now }).reuse, false, "a live tree is an agent working");
  assert.equal(stampReuse({ ...prev, panelAgent: { running: 1 } }, stamp, { now }).reuse, false, "a running panel agent is work");
  assert.equal(stampReuse({ ...prev, verdictStale: true }, stamp, { now }).reuse, false, "a stale verdict wants a full scan");
  assert.equal(stampReuse({ ...prev, verdict: "RELEASED" }, stamp, { now }).reuse, false, "a released row is re-read");
  assert.equal(stampReuse({ ...prev, error: "not a git worktree" }, stamp, { now }).reuse, false, "an errored row is re-read");
  assert.equal(
    stampReuse(prev, stamp, { now: 1_000_000 + TREE_STAMP_HOLD_MS + 1 }).reuse,
    false,
    "a key nobody re-read inside the hold is read anyway, so an untracked edit is caught",
  );
  assert.equal(stampReuse(prev, stamp, { now, holdMs: 0 }).reuse, false, "a zero hold is the kill switch");
});

const PROJECT = { name: "proj", path: "sandbox/x", mainBranch: "main", remote: "", tier: "recent" };

// The scheduler seam, with the pool counted: what is asserted is whether a git read was asked for at all.
function schedulerOn(tree) {
  const store = new Store();
  store.ensureProject(PROJECT);
  // The panel's own spelling of a tree path: forward slashes, which is the row key both halves use.
  const treePath = tree.replace(/\\/g, "/");
  // What reconcile writes for a tree git lists and the store does not know yet: the row exists before it is read (a read
  // of a row the store does not hold is thrown away by design, so a pass cannot resurrect one that was deleted).
  store.putRow(PROJECT.name, { path: treePath, name: path.basename(tree), verdict: "…" }, "fast", { force: true });
  const calls = [];
  const rowFor = (wtPath) => ({
    path: wtPath.replace(/\\/g, "/"),
    name: path.basename(wtPath),
    branch: "work",
    head: git(wtPath, ["rev-parse", "--short", "HEAD"]),
    headFull: git(wtPath, ["rev-parse", "HEAD"]),
    ahead: 1,
    behind: 0,
    dirty: 0,
    untracked: 0,
    verdict: "UNMERGED (1 commit)",
  });
  const pool = {
    isBusy: () => false,
    canEnqueue: () => true,
    async run(task) {
      calls.push(task.wtPath);
      return rowFor(task.wtPath);
    },
  };
  const scheduler = new Scheduler({ config: { projects: [PROJECT], treeStampHoldSeconds: 300 }, store, pool, getProjects: () => [PROJECT] });
  // The collaborators a row read would otherwise reach for: none of them is what this test is about.
  scheduler.ctxFor = async () => ({ remoteRef: null, mainBranch: "main" });
  scheduler.decorate = async () => {};
  scheduler.sessionRoots = async () => new Map();
  scheduler.claudeRoots = async () => new Map();
  // A periodic pass reads at full depth (Scheduler.fullPassProject); the fast read is the tick, which escalates a
  // stale verdict to a full scan of its own.
  const read = (options = {}) => scheduler.readRow(PROJECT, treePath, "full", null, null, null, null, options);
  return { store, calls, read };
}

test("a tree whose stamp did not change is not re-scanned", async () => {
  const f = fleet();
  try {
    const h = schedulerOn(f.tree);
    const first = await h.read({ reuseIfStamped: true });
    assert.equal(h.calls.length, 1, "the first read is a real read");
    assert.ok(first.gitStamp, "the row records the key it was read at");
    const second = await h.read({ reuseIfStamped: true });
    assert.equal(h.calls.length, 1, "nothing moved, so no git process was started for the second read");
    assert.equal(second.scannedAt, first.scannedAt, "the row still says when its facts were really read");
    assert.equal(second.gitStamp, first.gitStamp, "and which state they were read at");

    writeFileSync(path.join(f.tree, "c.txt"), "three\n");
    git(f.tree, ["add", "c.txt"]);
    git(f.tree, ["commit", "-q", "-m", "third"]);
    const third = await h.read({ reuseIfStamped: true });
    assert.equal(h.calls.length, 2, "the HEAD ref moved, so the tree is read again");
    assert.notEqual(third.gitStamp, first.gitStamp, "and the row was read at a new key");
  } finally {
    f.clean();
  }
});

test("a read a route asked for is never answered from a stamp", async () => {
  const f = fleet();
  try {
    const h = schedulerOn(f.tree);
    await h.read({ reuseIfStamped: true });
    await h.read();
    assert.equal(h.calls.length, 2, "a click (the refresh route) re-reads the tree whatever the key says");
  } finally {
    f.clean();
  }
});

test("a live or dirty row is re-read even when its stamp matches", async () => {
  const f = fleet();
  try {
    const h = schedulerOn(f.tree);
    const first = await h.read({ reuseIfStamped: true });
    h.store.putRow(PROJECT.name, { ...first, live: true }, "fast", { force: true });
    await h.read({ reuseIfStamped: true });
    assert.equal(h.calls.length, 2, "an agent is working in the tree, so its row is read");
    h.store.putRow(PROJECT.name, { ...h.store.rowsFor(PROJECT.name)[0], live: false, dirty: 1 }, "fast", { force: true });
    await h.read({ reuseIfStamped: true });
    assert.equal(h.calls.length, 3, "an uncommitted edit is being written, so its row is read");
  } finally {
    f.clean();
  }
});
