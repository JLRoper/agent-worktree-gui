// The stale-archive rule and queue awareness in the cleanup planner and run.
//
// A tree older than the age floor, clean, and held by no open queue row is not kept forever when its branch still
// holds commits main lacks: the planner marks it `remove` with the `archive` proof, and the run archives the branch
// tip under `refs/archive/` before it removes the tree and deletes the branch. A tree an OPEN queue row (queued,
// running, ready or parked) names is skipped: the work may still run in it. A caller that did not read the queues
// (queueChecked false) keeps the pre-queue behaviour, which is how every older test fixture stays valid.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { planCleanup } from "../lib/cleanup-plan.js";
import { applyCleanup, readCleanup } from "../lib/cleanup-run.js";
import { configureRepo, git, ran } from "../tools/panel-testkit.mjs";

const PROJECT = { name: "demo", path: "/r", mainBranch: "main" };
const OLD = 48;
const TURNOVER = "20261201_0429_KEY-1_stale-container";

const tree = (over = {}) => ({
  path: "/r/.worktrees/x",
  branch: "wtgui/x",
  head: "a".repeat(40),
  dirty: false,
  dirtyFiles: [],
  cherry: { ahead: 2, unique: 2, equivalent: 0, measured: true },
  ancestor: false,
  ageHours: OLD,
  locked: false,
  liveJob: null,
  main: "main",
  queueOpen: false,
  queueTask: null,
  ...over,
});

const plan = (trees, opts = {}) =>
  planCleanup({ project: PROJECT, primaryPath: "/r", ownPath: "/panel/cwd", trees, queueChecked: true, ...opts });

const treeOf = (name, over = {}) => ({
  path: `/r/.worktrees/${name}`,
  branch: `wtgui/${name}`,
  head: "b".repeat(40),
  dirty: false,
  dirtyFiles: [],
  cherry: { ahead: 2, unique: 2, equivalent: 0, measured: true },
  ancestor: false,
  ageHours: OLD,
  locked: false,
  liveJob: null,
  main: "main",
  queueOpen: false,
  queueTask: null,
  ...over,
});

test("stale clean unlanded branch is archived-and-removed when the queues were read and hold no open row", () => {
  const r = plan([tree()]);
  const row = r.rows[0];
  assert.equal(row.verdict, "remove");
  assert.equal(row.call, "drop");
  assert.equal(row.proof.kind, "archive");
  assert.equal(row.stale, true);
  assert.match(row.reason, /archive the branch tip under refs\/archive\//);
  assert.equal(r.droppable, 1);
});

test("an open queue row holds its tree: skip with the row id and state", () => {
  const r = plan([tree({ queueOpen: true, queueTask: { id: 12, state: "queued" } })]);
  const row = r.rows[0];
  assert.equal(row.verdict, "skip");
  assert.match(row.reason, /an open queue row holds it \(#12 queued\)/);
});

test("a done queue row does not hold the tree: stale branch is still archived-and-removed", () => {
  const r = plan([tree({ queueOpen: false, queueTask: { id: 12, state: "done" } })]);
  assert.equal(r.rows[0].verdict, "remove");
  assert.equal(r.rows[0].proof.kind, "archive");
});

test("a caller that did not read the queues keeps the old merge rule", () => {
  const r = plan([tree()], { queueChecked: false });
  assert.equal(r.rows[0].verdict, "merge");
  assert.equal(r.rows[0].stale, false);
});

test("a young unlanded branch is still kept by the age floor", () => {
  const r = plan([tree({ ageHours: 5 })]);
  assert.equal(r.rows[0].verdict, "keep");
  assert.match(r.rows[0].reason, /younger than the 24 h age floor/);
  assert.equal(r.rows[0].stale, false);
});

test("a dirty unlanded branch is never archived: it keeps the merge rule that leaves the tree alone", () => {
  const r = plan([tree({ dirty: true, dirtyFiles: ["only-copy.txt"] })]);
  assert.equal(r.rows[0].verdict, "merge");
  assert.equal(r.rows[0].merge.treeKept, true);
  assert.equal(r.rows[0].stale, false);
});

test("stale dead turnover container with no child row is archived-and-removed", () => {
  const r = plan([tree({ branch: TURNOVER })]);
  const row = r.rows[0];
  assert.equal(row.turnoverContainer, true);
  assert.equal(row.verdict, "remove");
  assert.equal(row.proof.kind, "archive");
  assert.match(row.reason, /stale turnover container/);
});

test("a turnover container is still protected when the queues were not read", () => {
  const r = plan([tree({ branch: TURNOVER })], { queueChecked: false });
  assert.equal(r.rows[0].verdict, "keep");
  assert.match(r.rows[0].reason, /turnover branch/);
});

test("a turnover container with a child row stays protected even when stale", () => {
  const r = plan([
    tree({ branch: TURNOVER }),
    treeOf("child", { branch: "wtgui/child", parent: TURNOVER, cherry: { ahead: 1, unique: 1, equivalent: 0, measured: true } }),
  ]);
  const container = r.rows.find((row) => row.branch === TURNOVER);
  assert.equal(container.verdict, "keep");
  assert.match(container.reason, /worktree row was cut from it/);
});

function branchRepo() {
  const base = mkdtempSync(path.join(os.tmpdir(), "cleanup-stale-"));
  const repo = path.join(base, "repo");
  git(base, "init", "-q", "-b", "main", "repo");
  configureRepo(repo);
  writeFileSync(path.join(repo, "file.txt"), "base\n", "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "root");
  git(repo, "checkout", "-q", "-b", "wtgui/holder");
  writeFileSync(path.join(repo, "holder.txt"), "work main lacks\n", "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "holder work");
  git(repo, "checkout", "-q", "main");
  return { base, repo };
}

test("applyCleanup archives the branch tip under refs/archive before removing the tree and deleting the branch", async () => {
  const { base, repo } = branchRepo();
  try {
    const head = git(repo, "rev-parse", "wtgui/holder").trim();
    const planDoc = {
      main: "main",
      rows: [
        {
          path: "/r/.worktrees/holder",
          branch: "wtgui/holder",
          head,
          dirty: false,
          dirtyFiles: [],
          ahead: 1,
          proof: { kind: "archive", detail: "wtgui/holder is not proved landed" },
          verdict: "remove",
          call: "drop",
          reason: "stale branch",
        },
      ],
    };
    const removed = [];
    const out = await applyCleanup({
      project: { name: "demo", path: repo },
      plan: planDoc,
      now: new Date(2026, 11, 31, 12, 0),
      removeTree: async (args) => {
        removed.push(args.target);
        return { ok: true };
      },
    });
    const row = out.rows[0];
    assert.equal(row.result.ok, true, row.result.why);
    assert.match(row.result.why, /archived at refs\/archive\/20261231-1200\/wtgui-holder and deleted \(archive\)/);
    assert.deepEqual(removed, ["/r/.worktrees/holder"]);
    const archived = git(repo, "for-each-ref", "--format=%(refname) %(objectname)", "refs/archive/").trim();
    assert.match(archived, /refs\/archive\/20261231-1200\/wtgui-holder/);
    assert.match(archived, new RegExp(head));
    assert.equal(ran(repo, "rev-parse", "--verify", "refs/heads/wtgui/holder"), false, "the branch ref is deleted");
    assert.equal(out.counts.remove, 1);
    assert.equal(out.counts.failed, 0);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("an archive row whose head was never read removes nothing", async () => {
  let removed = 0;
  const out = await applyCleanup({
    project: { name: "demo", path: "/r/not-a-checkout" },
    plan: {
      main: "main",
      rows: [
        {
          path: "/r/.worktrees/x",
          branch: "wtgui/x",
          head: null,
          dirty: false,
          dirtyFiles: [],
          ahead: 2,
          proof: { kind: "archive", detail: "stale" },
          verdict: "remove",
          call: "drop",
          reason: "stale branch",
        },
      ],
    },
    removeTree: async () => {
      removed += 1;
      return { ok: true };
    },
  });
  assert.equal(removed, 0, "the remover is never called when the archive could not be pinned");
  assert.equal(out.rows[0].result.ok, false);
  assert.match(out.rows[0].result.why, /nothing was removed/);
  assert.match(out.rows[0].result.why, /never read/);
});

test("a failed removal after archiving keeps the branch and says where the archive is", async () => {
  const { base, repo } = branchRepo();
  try {
    const head = git(repo, "rev-parse", "wtgui/holder").trim();
    const out = await applyCleanup({
      project: { name: "demo", path: repo },
      plan: {
        main: "main",
        rows: [
          {
            path: "/r/.worktrees/holder",
            branch: "wtgui/holder",
            head,
            dirty: false,
            dirtyFiles: [],
            ahead: 1,
            proof: { kind: "archive", detail: "stale" },
            verdict: "remove",
            call: "drop",
            reason: "stale branch",
          },
        ],
      },
      now: new Date(2026, 11, 31, 12, 0),
      removeTree: async () => ({ ok: false, error: "still busy", step: "the remove tree step", path: "/r/.worktrees/holder" }),
    });
    const row = out.rows[0];
    assert.equal(row.result.ok, false);
    assert.equal(row.result.acted, false);
    assert.equal(ran(repo, "rev-parse", "--verify", "refs/heads/wtgui/holder"), true, "the branch stays when the tree removal failed");
    assert.equal(ran(repo, "rev-parse", "--verify", "refs/archive/20261231-1200/wtgui-holder"), true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("readCleanup reads the queue rows: an open row skips the tree, a done row leaves it eligible", async () => {
  const base = mkdtempSync(path.join(os.tmpdir(), "cleanup-stale-read-"));
  const repo = path.join(base, "repo");
  try {
    git(base, "init", "-q", "-b", "main", "repo");
    configureRepo(repo);
    writeFileSync(path.join(repo, "file.txt"), "base\n", "utf8");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "root");
    const wt = path.join(repo, ".worktrees", "old");
    git(repo, "worktree", "add", "-q", "-b", "wtgui/old", wt, "main");
    writeFileSync(path.join(wt, "old.txt"), "old work\n", "utf8");
    git(wt, "add", "-A");
    const oldDate = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
    git(wt, ["commit", "-qm", "old work"], { env: { GIT_AUTHOR_DATE: oldDate, GIT_COMMITTER_DATE: oldDate } });
    const project = { name: "fixture", path: repo, mainBranch: "main" };
    const prReader = async () => ({ ok: true, answered: true, repo: "x/y", byBranch: new Map(), prs: 0 });
    const ownPath = path.join(base, "panel-cwd");

    const open = await readCleanup({
      project,
      ownPath,
      prReader,
      queueTasks: [{ id: 8, state: "queued", worktree: wt, assistantId: "assistant-1" }],
    });
    assert.equal(open.ok, true);
    const openRow = open.plan.rows.find((row) => row.branch === "wtgui/old");
    assert.equal(openRow.verdict, "skip");
    assert.match(openRow.reason, /an open queue row holds it \(#8 queued\)/);

    const done = await readCleanup({
      project,
      ownPath,
      prReader,
      queueTasks: [{ id: 8, state: "done", worktree: wt, assistantId: "assistant-1" }],
    });
    const doneRow = done.plan.rows.find((row) => row.branch === "wtgui/old");
    assert.equal(doneRow.verdict, "remove", doneRow.reason);
    assert.equal(doneRow.proof.kind, "archive");

    const unchecked = await readCleanup({ project, ownPath, prReader });
    const oldRow = unchecked.plan.rows.find((row) => row.branch === "wtgui/old");
    assert.equal(oldRow.verdict, "merge");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
