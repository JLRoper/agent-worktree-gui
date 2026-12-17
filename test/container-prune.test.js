// The CUT BOOK forgets (queue row 1161): lib/jobs.js `pruneParents`.
//
// The book (~/.wag/state/branch-parents.json) is keyed `tag:<hex>` / `tree:<path>` and capped at 500 by its own
// writer, which calls it "a lookup table for live trees, not a history" - but nothing ever removed a record, so for
// agent-worktree-gui 182 turnover records stood where 138 of them had neither a tree nor a branch. This file pins the
// method the panel's own slow pass calls: the rule is lib/parent-book-prune.js, and this is the book's half - what
// belongs to the project, what the facts say, and the write that survives a restart.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";

function shop() {
  const root = mkdtempSync(path.join(tmpdir(), "wag-cut-book-"));
  const projectDir = path.join(root, "demo");
  const jobs = new Jobs({
    config: { apiServer: { url: "http://127.0.0.1:1" }, jobsFile: path.join(root, "logs", "jobs.json"), jobMaxRuntimeSeconds: 60 },
    onEvent: () => {},
    onLog: () => {},
  });
  return { root, projectDir, jobs };
}

const treeOf = (projectDir, name) => path.join(projectDir, ".worktrees", name).replace(/\\/g, "/");
const bookOf = (jobs) => JSON.parse(readFileSync(jobs.parentsPath, "utf8"));

// Write a record the way a cut does, then return its key so the assertions can name the exact key the file holds.
async function record(jobs, projectDir, name, branch, parent, kind = "turnover") {
  await jobs.rememberParent(treeOf(projectDir, name), branch, parent, { kind, container: true, by: "a test" });
  const key = Object.keys(bookOf(jobs)).find((k) => String(bookOf(jobs)[k].branch) === branch);
  assert.ok(key, `the cut wrote a record for ${branch}`);
  return key;
}

test("a dead record is dropped, a record with a live tree or a branch is kept, and a parent with a kept child survives", async (t) => {
  const { root, projectDir, jobs } = shop();
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const gone = await record(jobs, projectDir, "gone-aaaaaa", "gone-aaaaaa", "main");
  const live = await record(jobs, projectDir, "live-bbbbbb", "live-bbbbbb", "main");
  const landed = await record(jobs, projectDir, "landed-cccccc", "landed-cccccc", "main");
  const parent = await record(jobs, projectDir, "parent-dddddd", "parent-dddddd", "main");
  const kid = await record(jobs, projectDir, "kid-eeeeee", "kid-eeeeee", "parent-dddddd");

  const out = await jobs.pruneParents({
    project: "demo",
    projectDir,
    worktrees: [treeOf(projectDir, "live-bbbbbb"), treeOf(projectDir, "kid-eeeeee")],
    branches: ["main", "live-bbbbbb", "landed-cccccc", "kid-eeeeee"],
    merged: ["landed-cccccc"],
    live: [treeOf(projectDir, "live-bbbbbb")],
  });

  const dropped = new Set(out.drop.map((row) => row.key));
  assert.equal(dropped.has(gone), true, "no tree in git and no branch in git: the record goes");
  assert.equal(dropped.has(landed), true, "a merged branch no live run holds: the record goes");
  assert.equal(dropped.has(live), false, "a live run holds its tree");
  assert.equal(dropped.has(kid), false, "its branch is still in git");
  assert.equal(dropped.has(parent), false, "a kept record names it as its parent");
  assert.equal(out.refused, "");

  // The writes are real: the file a restart reads no longer carries the dead keys, and still carries the kept ones.
  const saved = JSON.parse(readFileSync(jobs.parentsPath, "utf8"));
  assert.equal(saved[gone], undefined);
  assert.equal(saved[landed], undefined);
  assert.ok(saved[live]);
  assert.ok(saved[parent]);
  assert.ok(saved[kid]);
});

test("a worktree list git did not answer drops nothing, and says so", async (t) => {
  const { root, projectDir, jobs } = shop();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const gone = await record(jobs, projectDir, "gone-aaaaaa", "gone-aaaaaa", "main");
  const out = await jobs.pruneParents({ project: "demo", projectDir, worktrees: null, branches: ["main"], merged: ["gone-aaaaaa"] });
  assert.deepEqual(out.drop, []);
  assert.match(out.refused, /worktree list/);
  assert.ok(JSON.parse(readFileSync(jobs.parentsPath, "utf8"))[gone], "the record is still in the file");
});

test("a project's records are the ones under its own checkout: another project's tree is never judged", async (t) => {
  const { root, projectDir, jobs } = shop();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const mine = await record(jobs, projectDir, "mine-aaaaaa", "mine-aaaaaa", "main");
  const elsewhere = path.join(root, "other", ".worktrees", "theirs-bbbbbb").replace(/\\/g, "/");
  await jobs.rememberParent(elsewhere, "theirs-bbbbbb", "main", { kind: "turnover", container: true, by: "a test" });
  const theirKey = Object.keys(JSON.parse(readFileSync(jobs.parentsPath, "utf8"))).find(
    (k) => String(JSON.parse(readFileSync(jobs.parentsPath, "utf8"))[k].branch) === "theirs-bbbbbb",
  );

  const out = await jobs.pruneParents({ project: "demo", projectDir, worktrees: [], branches: ["main"], merged: [], live: [] });
  assert.deepEqual(out.drop.map((row) => row.key), [mine], "only this project's dead record is dropped");
  assert.ok(JSON.parse(readFileSync(jobs.parentsPath, "utf8"))[theirKey], "the other project's record is untouched");
});
