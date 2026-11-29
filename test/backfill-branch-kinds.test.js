// THE BACKFILL WRITES ONLY WHAT A ROW STATES.
//
// The book `~/.wag/state/branch-parents.json` holds trees cut before the assistant SPAWN wrote a kind (row 746). The
// named step that fills them in is `lib/branch-kind-backfill.js`, run by `tools/backfill-branch-kinds.mjs`. Its one
// rule is the reader's: a record is given a kind ONLY where the evidence states one - a row that says `research` or
// `turnover` states that, and every other record keeps `kind: null` with the reason written beside it. A branch NAME
// is never evidence: `wtgui/read-row-644...` says nothing about what the tree is.
//
// This file pins the rule on a fixture book, a fixture queue and a fixture job store, all in a temp directory. It does
// not read the panel's real state: a test that reads the live book goes red when the reader cuts a tree.
//
// What is pinned:
//   1. a row stating `research` writes `research`, and the record says the word was the ROW's (`statedKind`), names the
//      row it came from, and carries `localOnly` from the one list that decides it;
//   2. a row stating `turnover` writes `turnover` - the row's word is recorded as stated, not re-judged;
//   3. a row that states nothing leaves `kind` absent and carries a `kindReason` naming that row;
//   4. a record no row names leaves `kind` absent and carries a reason saying so;
//   5. a SPAWN FROM cut records the branch it was cut from as the parent;
//   6. a record that already states a kind is untouched, whatever wrote it;
//   7. a book record with no assistant-spawn job behind it is out of scope: hand-cut trees and turnover containers are
//      not this step's business, and are not even given a reason;
//   8. a second run writes nothing new: the step is idempotent.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { backfillPlan, runBackfill } from "../lib/branch-kind-backfill.js";
import { slash, startPanel } from "../tools/panel-testkit.mjs";

const AT = "2026-11-29T03:00:00.000Z";
// A fixture path, not a folder on this machine: the absolute-paths gate refuses a drive-letter path a branch adds, and a
// test needs no real directory.
const tree = (dir, tag) => `sandbox/demo/.worktrees/${dir}-${tag}`;

// A book in the shape `lib/jobs.js rememberParent` writes: one record per tree, keyed by its tag.
function fixtureBook() {
  return {
    "tag:aaaa11": { parent: "main", branch: "wtgui/alpha-aaaa11", tree: tree("alpha", "aaaa11"), at: AT },
    "tag:bbbb22": { parent: "main", branch: "wtgui/beta-bbbb22", tree: tree("beta", "bbbb22"), at: AT },
    "tag:cccc33": { parent: "main", branch: "wtgui/gamma-cccc33", tree: tree("gamma", "cccc33"), at: AT },
    "tag:dddd44": {
      parent: "feature/roll-up",
      branch: "wtgui/delta-dddd44",
      tree: tree("delta", "dddd44"),
      at: AT,
      kind: "research",
      statedKind: "research",
      localOnly: true,
      by: "the assistant's SPAWN (row 9) for assistant-3",
    },
    // A tree the panel cut for the reader: no assistant-spawn job, so this step has no business with it.
    "tag:eeee55": { parent: "main", branch: "wtgui/epsilon-eeee55", tree: tree("epsilon", "eeee55"), at: AT },
  };
}

// Two rows: one states what its tree is, one says nothing. Rows are the queue's own records (`tasks[]`), so the shape
// here is the shape `lib/assistant/queue.js pickTask` writes.
function fixtureRows() {
  return [
    { assistant: "assistant-3", file: "queue.json", task: { id: 1, state: "done", worktree: tree("alpha", "aaaa11"), kind: "research", title: "read the seams" } },
    { assistant: "assistant-3", file: "queue.json", task: { id: 2, state: "done", worktree: null, threadTrees: { "th-1": { path: tree("beta", "bbbb22"), project: "demo" } }, threads: ["th-1"], title: "the one nobody labelled" } },
    { assistant: "assistant-3", file: "queue-archive.json", task: { id: 3, state: "done", worktree: tree("gamma", "cccc33"), kind: "turnover", title: "the container's own row" } },
  ];
}

// The job store's own shape, reduced to the fields the step reads: a cut by an assistant SPAWN says so, and a SPAWN
// FROM says which branch it started at.
function fixtureJobs() {
  const spawn = (id, dir, tag, extra = {}) => ({
    id,
    worktreePath: tree(dir, tag),
    branch: `wtgui/${dir}-${tag}`,
    origin: { kind: "assistant-spawn", project: "demo", ...(extra.fromRef ? { fromRef: extra.fromRef } : {}) },
  });
  return [
    spawn("job-a", "alpha", "aaaa11"),
    spawn("job-b", "beta", "bbbb22"),
    spawn("job-c", "gamma", "cccc33"),
    spawn("job-d", "delta", "dddd44"),
    // …and NOTHING for epsilon-eeee55: a tree the panel cut by hand is not an assistant-spawned tree.
  ];
}

function sandbox(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-kind-backfill-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return dir;
}

test("a fixture book writes only the records its rows state, and every unstated one keeps a null kind and a reason", async (t) => {
  sandbox(t);
  const book = fixtureBook();
  const rows = fixtureRows();
  const jobs = fixtureJobs();

  const plan = backfillPlan({ book, rows, jobs });
  assert.equal(plan.counts.candidates, 3, `three assistant-spawned records with no kind: ${JSON.stringify(plan.counts)}`);
  assert.equal(plan.counts.stated, 2, "two of the three have a row that says what the tree is");
  assert.equal(plan.counts.unstated, 1, "the third states nothing");
  assert.equal(plan.counts.alreadyKind, 1, "the record that already said research is not re-decided");

  // The write is captured, not performed: the module must hand the panel's own writer the fields it decided, and the
  // test reads what it would write before a live book is touched.
  const written = [];
  const out = await runBackfill({ book, rows, jobs, apply: true, write: async (rec) => written.push(rec) });
  assert.equal(out.counts.wrote, 3, "every candidate is written - the one unstated record carries the reason");

  const byBranch = new Map(written.map((rec) => [rec.branch, rec]));

  const alpha = byBranch.get("wtgui/alpha-aaaa11");
  assert.equal(alpha.kind, "research", "the row said research, so the record says research");
  assert.equal(alpha.statedKind, "research", "the record says the word was the ROW's");
  assert.equal(alpha.localOnly, true, "a research tree is local only, from the one list that decides it");
  assert.match(String(alpha.by || ""), /backfill/i, `the record names the step that wrote it: ${alpha.by}`);
  assert.match(String(alpha.by || ""), /row 1\b/, `the record names the row the kind came from: ${alpha.by}`);
  assert.equal(alpha.kindReason, undefined, "a stated kind needs no excuse");

  const gamma = byBranch.get("wtgui/gamma-cccc33");
  assert.equal(gamma.kind, "turnover", "a turnover row is turnover: the row's own word is recorded, not re-judged");
  assert.equal(gamma.statedKind, "turnover");

  const beta = byBranch.get("wtgui/beta-bbbb22");
  assert.equal(beta.kind, null, "a row that states no kind writes no kind");
  assert.equal(beta.statedKind, null, "and nothing is claimed on the row's behalf");
  assert.match(String(beta.kindReason || ""), /row 2\b.*states no kind|states no kind.*row 2\b/, `the reason names the row that said nothing: ${beta.kindReason}`);

  const delta = byBranch.get("wtgui/delta-dddd44");
  assert.equal(delta, undefined, "a record that already states a kind is not touched, whatever wrote it");

  // epsilon is in neither the plan nor the write: it has no assistant-spawn job behind it.
  assert.equal(byBranch.has("wtgui/epsilon-eeee55"), false, "a hand-cut tree is out of scope");
  assert.equal(plan.entries.some((e) => e.branch === "wtgui/epsilon-eeee55"), false);
});

test("a SPAWN FROM cut records the branch it started at as its parent, and a record with no row says so", async (t) => {
  sandbox(t);
  const book = {
    // Cut from another tree's branch: the job is the evidence, and the record already carries it.
    "tag:1111aa": { parent: "wtgui/feature-roll-up-0f0f0f", branch: "wtgui/from-1111aa", tree: tree("from", "1111aa"), at: AT },
    // Cut from main, no row survives: nothing names a kind.
    "tag:2222bb": { parent: "main", branch: "wtgui/orphan-2222bb", tree: tree("orphan", "2222bb"), at: AT },
  };
  const jobs = [
    { id: "job-f", worktreePath: tree("from", "1111aa"), branch: "wtgui/from-1111aa", origin: { kind: "assistant-spawn", fromRef: "wtgui/feature-roll-up-0f0f0f" } },
    { id: "job-o", worktreePath: tree("orphan", "2222bb"), branch: "wtgui/orphan-2222bb", origin: { kind: "assistant-spawn", fromRef: "main" } },
  ];
  const written = [];
  await runBackfill({ book, rows: [], jobs, apply: true, write: async (rec) => written.push(rec) });
  const byBranch = new Map(written.map((rec) => [rec.branch, rec]));

  const from = byBranch.get("wtgui/from-1111aa");
  assert.equal(from.parent, "wtgui/feature-roll-up-0f0f0f", "SPAWN FROM names the parent, and the record keeps it");
  assert.equal(from.kind, null, "a parent branch is not a kind: the tree's kind stays unstated");

  const orphan = byBranch.get("wtgui/orphan-2222bb");
  assert.equal(orphan.parent, "main", "a cut from main keeps main as its parent");
  assert.equal(orphan.kind, null);
  assert.match(String(orphan.kindReason || ""), /no queue row/i, `the reason says no row names this tree: ${orphan.kindReason}`);
});

test("a SPAWN cut the book never recorded is written from the job, with its parent and no kind", async (t) => {
  sandbox(t);
  const book = {
    // One recorded tree, so the pass over the book has something to do; the second tree is only in the job store.
    "tag:3333cc": { parent: "main", branch: "wtgui/recorded-3333cc", tree: tree("recorded", "3333cc"), at: AT },
  };
  const jobs = [
    { id: "job-r", worktreePath: tree("recorded", "3333cc"), branch: "wtgui/recorded-3333cc", origin: { kind: "assistant-spawn", fromRef: "main" } },
    { id: "job-u", worktreePath: tree("unrecorded", "4444dd"), branch: "wtgui/unrecorded-4444dd", origin: { kind: "assistant-spawn", fromRef: "feature/roll-up" } },
  ];
  const written = [];
  const out = await runBackfill({ book, rows: [], jobs, apply: true, write: async (rec) => written.push(rec) });
  const byBranch = new Map(written.map((rec) => [rec.branch, rec]));
  assert.equal(out.counts.noRecord, 1, "one candidate came from the job store, not the book");
  const unrecorded = byBranch.get("wtgui/unrecorded-4444dd");
  assert.ok(unrecorded, "a tree the book never recorded is still written");
  assert.equal(unrecorded.parent, "feature/roll-up", "the SPAWN FROM branch is the parent the job evidences");
  assert.equal(unrecorded.kind, null, "no row states a kind, so none is written");
  assert.match(String(unrecorded.kindReason || ""), /no queue row/i);
  assert.equal(out.entries.find((e) => e.branch === "wtgui/unrecorded-4444dd")?.source, "job");
});

test("a tree that is gone is counted, named and skipped - the book is a lookup table for live trees", async (t) => {
  sandbox(t);
  const book = { "tag:5555ee": { parent: "main", branch: "wtgui/gone-5555ee", tree: tree("gone", "5555ee"), at: AT } };
  const jobs = [{ id: "job-g", worktreePath: tree("gone", "5555ee"), branch: "wtgui/gone-5555ee", origin: { kind: "assistant-spawn", fromRef: "main" } }];
  const written = [];
  const out = await runBackfill({ book, rows: [], jobs, treeExists: () => false, apply: true, write: async (rec) => written.push(rec) });
  assert.equal(written.length, 0, "no record is written for a tree that is gone");
  assert.equal(out.counts.gone, 1);
  assert.equal(out.counts.wrote, 0);
  const entry = out.entries[0];
  assert.equal(entry.exists, false);
  assert.equal(entry.write, null);
  assert.match(String(entry.kindReason || ""), /no queue row/i, "the reason is still reported, so a reader sees what would have been written");
});

test("a second run writes nothing: the step never revisits a record it already answered", async (t) => {
  sandbox(t);
  const book = fixtureBook();
  const rows = fixtureRows();
  const jobs = fixtureJobs();
  const written = [];
  await runBackfill({ book, rows, jobs, apply: true, write: async (rec) => written.push(rec) });
  // The first run's writes ARE the book now: put them back and run again, as the panel would after a restart.
  for (const rec of written) {
    const key = Object.keys(book).find((k) => book[k].branch === rec.branch && book[k].tree === rec.tree);
    book[key] = { ...book[key], ...rec };
  }
  written.length = 0;
  const plan = backfillPlan({ book, rows, jobs });
  assert.equal(plan.counts.candidates, 0, `nothing left to backfill: ${JSON.stringify(plan.counts)}`);
  await runBackfill({ book, rows, jobs, apply: true, write: async (rec) => written.push(rec) });
  assert.equal(written.length, 0, "the second run writes nothing");
});

test("dry run: no apply, no write, and the counts still read", async (t) => {
  sandbox(t);
  const written = [];
  const out = await runBackfill({ book: fixtureBook(), rows: fixtureRows(), jobs: fixtureJobs(), apply: false, write: async (rec) => written.push(rec) });
  assert.equal(written.length, 0, "a dry run writes nothing");
  assert.equal(out.counts.wrote, 0);
  assert.equal(out.counts.candidates, 3, "it still counts what it would do");
  assert.ok(out.entries.every((e) => e.kindReason || e.kind), "every entry says what it would be and why");
});

// ---- the read-back, through the panel's own HTTP route ------------------------------------------------------------
// The row asks for the record to be READ BACK through the panel API, not inferred from the file: GET /api/worktree/kind
// answers the record itself (kind-lift WRITES, so it cannot be used to look one up), and a reason-only record has to
// come back with its reason or the page cannot say why the tree has no kind.
test("a backfilled record reads back through the panel API, reason included, and a stranger is a 404", async (t) => {
  const base = mkdtempSync(path.join(os.tmpdir(), "wtgui-kind-route-"));
  const bookPath = path.join(base, "logs", "branch-parents.json");
  mkdirSync(path.dirname(bookPath), { recursive: true });
  const treePath = slash(path.join(base, "repos", "proj", ".worktrees", "live-aaaa11"));
  writeFileSync(
    bookPath,
    `${JSON.stringify({
      "tag:aaaa11": {
        parent: "main",
        branch: "wtgui/live-aaaa11",
        tree: treePath,
        at: AT,
        by: "the branch-kind backfill",
        kindReason: "row 7 states no kind, so nothing states what this tree is",
      },
    })}\n`,
    "utf8",
  );
  const kit = await startPanel({ config: { scanRoots: [path.join(base, "repos")], branchParentsFile: bookPath } });
  t.after(async () => {
    await kit.stop();
    rmSync(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });

  const read = await fetch(`${kit.base}/api/worktree/kind?path=${encodeURIComponent(treePath)}&branch=${encodeURIComponent("wtgui/live-aaaa11")}`);
  assert.equal(read.status, 200, `the record is readable: ${read.status}`);
  const body = await read.json();
  assert.equal(body.branchKind, null, "a reason-only record has no kind, and the route says so rather than 404");
  assert.equal(body.branchKindReason, "row 7 states no kind, so nothing states what this tree is", "the reason comes back with the record");
  assert.equal(body.branchKindParent, "main");
  assert.equal(body.branchKindBy, "the branch-kind backfill", "the record says which step wrote it");

  const miss = await fetch(`${kit.base}/api/worktree/kind?path=${encodeURIComponent(path.join(base, "nowhere"))}&branch=nothing`);
  assert.equal(miss.status, 404, "no record is a 404, the same absence kind-lift reports");
});
