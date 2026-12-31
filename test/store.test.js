// A row is "safe to remove" when its WORK is accounted for, not when the word MERGED happens to be in its
// verdict. This repo lands by rebase and squash, so a landed branch can read UNMERGED forever (its patch-id
// no longer matches), and a branch that never committed anything reads NO COMMITS. Both are rows the reader
// is meant to clear. Keying the flag on MERGED alone left every zero-commit tree out of the count, which is
// how merged work kept sitting on the board with nothing marking it as removable.
import assert from "node:assert/strict";
import test from "node:test";
import { Store } from "../lib/store.js";

const PROJECT = "proj";
const MAIN = "main";

function row(fields) {
  const s = new Store();
  s.ensureProject({ name: PROJECT, mainBranch: MAIN });
  s.putRow(PROJECT, { path: "C:/tmp/wt", dirty: 0, untracked: 0, ...fields }, "full");
  return s.rowsFor(PROJECT)[0];
}

test("MERGED with a clean tree is safe to remove", () => {
  for (const verdict of ["MERGED", "MERGED (3 commits)", "MERGED (squash/rebase, 2 commits)", "MERGED (content identical)"]) {
    assert.equal(row({ branch: "wtgui/a", verdict }).mergeable, true, verdict);
  }
});

test("NO COMMITS with a clean tree is safe to remove: there is nothing on the branch to lose", () => {
  assert.equal(row({ branch: "wtgui/b", verdict: "NO COMMITS" }).mergeable, true);
});

test("NO COMMITS? is not: an unread reflog means nothing is known", () => {
  assert.equal(row({ branch: "wtgui/c", verdict: "NO COMMITS?" }).mergeable, false);
});

test("UNMERGED is not safe to remove, whatever its commit count", () => {
  for (const verdict of ["UNMERGED (1 commit)", "UNMERGED (7 commits)", "UNMERGED (?)"]) {
    assert.equal(row({ branch: "wtgui/d", verdict }).mergeable, false, verdict);
  }
});

test("ON MAIN and EMPTY REPO are never offered: removing the main checkout is not a cleanup", () => {
  assert.equal(row({ branch: MAIN, verdict: "ON MAIN", ahead: 0 }).mergeable, false);
  assert.equal(row({ branch: "wtgui/e", verdict: "EMPTY REPO" }).mergeable, false);
});

test("a stale or unknown verdict is not safe to remove", () => {
  for (const verdict of ["\u2026", "ERROR"]) {
    assert.equal(row({ branch: "wtgui/f", verdict }).mergeable, false, verdict);
  }
});

test("uncommitted work disqualifies a merged row: the tree is the only copy", () => {
  assert.equal(row({ branch: "wtgui/g", verdict: "MERGED (2 commits)", dirty: 1 }).mergeable, false);
  assert.equal(row({ branch: "wtgui/g", verdict: "MERGED (2 commits)", untracked: 3 }).mergeable, false);
  assert.equal(row({ branch: "wtgui/g", verdict: "NO COMMITS", dirty: 1 }).mergeable, false);
});

test("a live run disqualifies a merged row: a worker mid-turn may not have written its first file yet", () => {
  assert.equal(row({ branch: "wtgui/h", verdict: "MERGED (1 commit)", live: true }).mergeable, false);
  assert.equal(row({ branch: "wtgui/h", verdict: "NO COMMITS", live: true }).mergeable, false);
});

test("the project summary counts every removable row, not just the merged ones", () => {
  const s = new Store();
  s.ensureProject({ name: PROJECT, mainBranch: MAIN });
  const put = (path, fields) => s.putRow(PROJECT, { path, dirty: 0, untracked: 0, ...fields }, "full");
  put("C:/tmp/1", { branch: "wtgui/1", verdict: "MERGED (2 commits)" });
  put("C:/tmp/2", { branch: "wtgui/2", verdict: "NO COMMITS" });
  put("C:/tmp/3", { branch: "wtgui/3", verdict: "UNMERGED (1 commit)" });
  put("C:/tmp/4", { branch: MAIN, verdict: "ON MAIN", ahead: 0 });
  assert.equal(s.summaryFor(PROJECT).removable, 2);
  assert.equal(s.summaryFor(PROJECT).total, 4);
});

// ---- THE PER-PROJECT ROW INDEX (queue row 1820) ---------------------------------------------------------------
//
// `rowsFor` used to filter the whole rows Map on every call. It now answers from an index kept per project, and these
// tests pin the only thing that matters about that: it answers EXACTLY what the full scan answered, in the same order,
// through every write the store has - a put, a put of a key it already holds, a liveness touch, a redecorate, a drop,
// and a project's own removal.

// The reference: what rowsFor answered before the index existed, run against the store's own Map.
function scanFor(store, projectName) {
  const out = [];
  for (const [key, row] of store.rows) if (key.startsWith(`${projectName}::`)) out.push(row);
  return out;
}

function seeded() {
  const s = new Store();
  s.ensureProject({ name: "alpha", mainBranch: MAIN });
  s.ensureProject({ name: "beta", mainBranch: MAIN });
  return s;
}

test("rowsFor answers what the full scan answers, and only that project's rows", () => {
  const s = seeded();
  s.putRow("alpha", { path: "trees/a1", branch: "a1", verdict: "UNMERGED (1 commit)" }, "full");
  s.putRow("beta", { path: "trees/b1", branch: "b1", verdict: "UNMERGED (1 commit)" }, "full");
  s.putRow("alpha", { path: "trees/a2", branch: "a2", verdict: "UNMERGED (2 commits)" }, "full");
  s.putRow("beta", { path: "trees/b2", branch: "b2", verdict: "UNMERGED (3 commits)" }, "full");
  assert.deepEqual(s.rowsFor("alpha").map((r) => r.path), ["trees/a1", "trees/a2"]);
  assert.deepEqual(s.rowsFor("alpha").map((r) => r.path), scanFor(s, "alpha").map((r) => r.path));
  assert.deepEqual(s.rowsFor("beta").map((r) => r.path), scanFor(s, "beta").map((r) => r.path));
  assert.equal(s.rowsFor("gamma").length, 0, "a project with no rows answers none, not everybody's");
});

test("a put over a key the store holds replaces the row in place and never duplicates it", () => {
  const s = seeded();
  s.putRow("alpha", { path: "trees/a1", branch: "a1", verdict: "UNMERGED (1 commit)" }, "full");
  s.putRow("alpha", { path: "trees/a2", branch: "a2", verdict: "UNMERGED (1 commit)" }, "full");
  s.putRow("alpha", { path: "trees/a1", branch: "a1", verdict: "MERGED (1 commit)", ahead: 0 }, "full");
  const rows = s.rowsFor("alpha");
  assert.deepEqual(rows.map((r) => r.path), ["trees/a1", "trees/a2"], "the replaced key keeps its place");
  assert.equal(rows[0].verdict, "MERGED (1 commit)", "and the answer is the new row, not the old one");
  assert.deepEqual(rows.map((r) => r.path), scanFor(s, "alpha").map((r) => r.path));
});

test("the index follows a liveness touch and a redecorate, and both still mirror the full scan", () => {
  const s = seeded();
  s.putRow("alpha", { path: "trees/a1", branch: "a1", verdict: "UNMERGED (1 commit)" }, "full");
  s.putRow("alpha", { path: "trees/a2", branch: "a2", verdict: "UNMERGED (1 commit)" }, "full");
  s.touch("alpha", "trees/a1", { live: true });
  s.redecorate("alpha", { path: "trees/a2", pr: { number: 7, state: "OPEN" } });
  const rows = s.rowsFor("alpha");
  assert.equal(rows[0].live, true, "a touch is visible through the index");
  assert.equal(rows[1].pr.number, 7, "so is a decoration");
  assert.deepEqual(rows.map((r) => r.path), scanFor(s, "alpha").map((r) => r.path));
});

test("a dropped row leaves the index, and a dropped project leaves no rows behind", () => {
  const s = seeded();
  s.putRow("alpha", { path: "trees/a1", branch: "a1", verdict: "UNMERGED (1 commit)" }, "full");
  s.putRow("alpha", { path: "trees/a2", branch: "a2", verdict: "UNMERGED (1 commit)" }, "full");
  s.putRow("beta", { path: "trees/b1", branch: "b1", verdict: "UNMERGED (1 commit)" }, "full");
  s.dropRow("alpha", "trees/a1");
  assert.deepEqual(s.rowsFor("alpha").map((r) => r.path), ["trees/a2"]);
  assert.deepEqual(s.rowsFor("alpha").map((r) => r.path), scanFor(s, "alpha").map((r) => r.path));
  assert.equal(s.dropProject("alpha"), true);
  assert.equal(s.rowsFor("alpha").length, 0, "the project's rows go with it");
  assert.equal(s.rowIndex.has("alpha"), false, "and the index keeps no empty slice for it");
  assert.deepEqual(s.rowsFor("beta").map((r) => r.path), ["trees/b1"], "another project's rows are untouched");
});

test("rowsFor hands back a fresh array: sorting one does not reorder the index", () => {
  const s = seeded();
  s.putRow("alpha", { path: "trees/a1", branch: "a1" }, "full");
  s.putRow("alpha", { path: "trees/a2", branch: "a2" }, "full");
  const first = s.rowsFor("alpha");
  first.sort((a, b) => String(b.path).localeCompare(String(a.path)));
  assert.deepEqual(s.rowsFor("alpha").map((r) => r.path), ["trees/a1", "trees/a2"], "the store's order is its own");
});
