// THE FIVE STORES THAT STILL NAME A TREE NOBODY HAS: one rule per shape, and the acceptance row 1236 named.
//
// The acceptance, in its own words: a fixture store holding one entry for a dead tree, one for a live tree and one
// whose branch still exists must drop EXACTLY the dead one. This file builds that fixture for every shape the rule
// knows, on a throwaway repository, and then checks the two things a scrub owes a reader: the entries that stayed say
// why, and the entries that went are gone from the FILE, read back, not from a plan object.
//
// The fixture is deliberately small and readable. One repository; a branch that exists (`keep-branch`); a worktree
// that stands (`live`); a path that never existed (`dead`); a path that is gone under a branch that is not
// (`gone-elsewhere`). Every store is filled with those three subjects plus the one shape-only case each store adds:
// a pair with one live side, a tree record with no branch, a release request nobody has answered, and a memo.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { configureRepo, git, GIT_TEST_ENV } from "../tools/panel-testkit.mjs";
import { CollisionBook } from "../lib/collision-book.js";
import { Initiatives } from "../lib/initiatives.js";
import { ReleaseRequests } from "../lib/worktrees.js";
import {
  NO_BRANCH_POLICY,
  SCRUB_STORES,
  STORE_VERDICT,
  TREE_VERDICT,
  branchesFromRefs,
  factsFromRepos,
  judgeTree,
  planStore,
  repoDirOf,
  storeById,
  tallyKept,
} from "../lib/stale-store-scrub.js";
import { applyScrub, formatPlan, makeFacts, planScrub, readJson, readBranchSources } from "../tools/stale-store-scrub.mjs";
import { branchSources, CUT_BOOK_FILE, cutBookBranches, planBranchBackfill } from "../lib/initiatives-branch-sources.js";

const slash = (p) => String(p).replace(/\\/g, "/");
const roots = [];
function scratch(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wtgui-scrub-${prefix}-`));
  roots.push(dir);
  return slash(dir);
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

/** One repository with a branch that exists, a worktree that stands, and two paths that do not. */
function fixtureRepo() {
  const repo = scratch("repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  writeFileSync(path.join(repo, "README.md"), "the fixture\n");
  git(repo, ["add", "--", "README.md"]);
  git(repo, ["commit", "-q", "-m", "the first commit"], { env: { ...GIT_TEST_ENV } });
  // A branch that exists but has no tree: the "whose branch still exists" case.
  git(repo, ["branch", "keep-branch", "main"]);
  // A worktree that stands, on its own branch: the "live tree" case.
  const live = `${repo}/.worktrees/live`;
  git(repo, ["worktree", "add", "-q", "-b", "live-branch", live, "main"]);
  return {
    repo,
    live,
    // A path that never existed: the "dead tree" case.
    dead: `${repo}/.worktrees/dead`,
    // A path that is gone under a branch that is not in the repo: also dead by the rule.
    goneWithLiveBranch: `${repo}/.worktrees/gone-elsewhere`,
    // A path that is gone under a branch that IS in the repo: kept.
    goneKeepBranch: `${repo}/.worktrees/gone-under-keep-branch`,
    // A path the disk cannot answer for: the "facts cannot decide" case, kept and counted.
    unknown: `${repo}/.worktrees/unknown`,
  };
}

function writeStore(dir, file, doc) {
  writeFileSync(path.join(dir, file), `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  return path.join(dir, file);
}

/** A state directory holding all five files, each with the three subjects the acceptance names. */
function fixtureState(f, { cacheDoc = true, unknown = false } = {}) {
  const dir = scratch("state");
  writeStore(dir, "collisions.json", {
    version: 1,
    savedAt: "2026-12-18T00:00:00.000Z",
    records: [
      {
        key: "dead",
        project: "fixture",
        source: "detected",
        a: { path: f.dead, name: "dead", branch: "dead-branch" },
        b: { path: f.dead, name: "dead", branch: "dead-branch-2" },
      },
      {
        key: "live",
        project: "fixture",
        source: "detected",
        a: { path: f.live, name: "live", branch: "live-branch" },
        b: { path: f.live, name: "live", branch: "live-branch" },
      },
      {
        key: "branch-live",
        project: "fixture",
        source: "reported",
        a: { path: f.goneKeepBranch, name: "gone-under-keep-branch", branch: "keep-branch" },
        b: { path: f.goneWithLiveBranch, name: "gone-elsewhere", branch: "keep-branch" },
      },
      {
        // one dead side and one live side: the pair is kept, and the sentence names the side that stands
        key: "half-dead",
        project: "fixture",
        source: "detected",
        a: { path: f.dead, name: "dead", branch: "dead-branch" },
        b: { path: f.live, name: "live", branch: "live-branch" },
      },
    ],
  });
  writeStore(dir, "initiatives.json", {
    version: 1,
    savedAt: "2026-12-18T00:00:00.000Z",
    initiatives: [{ id: "init_fixture", title: "the fixture" }],
    trees: {
      [f.dead.toLowerCase()]: { path: f.dead, branch: "dead-branch", initiatives: ["init_fixture"], at: "2026-12-01T00:00:00.000Z", by: "assistant-3" },
      [f.live.toLowerCase()]: { path: f.live, branch: "live-branch", initiatives: ["init_fixture"], at: "2026-12-01T00:00:00.000Z", by: "assistant-3" },
      [f.goneKeepBranch.toLowerCase()]: { path: f.goneKeepBranch, branch: "keep-branch", initiatives: ["init_fixture"], at: "2026-12-01T00:00:00.000Z", by: "assistant-3" },
      // no branch recorded: the tree half answers and the branch half cannot, so it is kept with that reason
      [f.goneWithLiveBranch.toLowerCase()]: { path: f.goneWithLiveBranch, branch: null, initiatives: ["init_fixture"], at: "2026-12-01T00:00:00.000Z", by: "assistant-3" },
      // the disk cannot answer for this path: the one case the facts do not decide, kept and counted
      ...(unknown
        ? { [f.unknown.toLowerCase()]: { path: f.unknown, branch: null, initiatives: ["init_fixture"], at: "2026-12-01T00:00:00.000Z", by: "assistant-3" } }
        : {}),
    },
  });
  writeStore(dir, "releases.json", {
    version: 1,
    requests: {
      [`fixture::${f.dead}`]: { project: "fixture", path: f.dead, branch: "dead-branch", state: "removed", outcome: "removed", requestedAt: "2026-12-01T00:00:00.000Z" },
      [`fixture::${f.live}`]: { project: "fixture", path: f.live, branch: "live-branch", state: "refused", outcome: "refused", requestedAt: "2026-12-01T00:00:00.000Z" },
      [`fixture::${f.goneKeepBranch}`]: { project: "fixture", path: f.goneKeepBranch, branch: "keep-branch", state: "removed", outcome: "removed", requestedAt: "2026-12-01T00:00:00.000Z" },
      // a pending ask for a dead tree: kept, because it is an instruction nobody has answered
      [`fixture::${f.goneWithLiveBranch}`]: { project: "fixture", path: f.goneWithLiveBranch, branch: "dead-branch", state: "requested", requestedAt: "2026-12-01T00:00:00.000Z" },
    },
  });
  writeStore(dir, "permissions-history.json", {
    version: 1,
    seq: 3,
    entries: [
      { seq: 1, key: "req-1", requestId: "req-1", tree: "dead", treePath: f.dead, project: "fixture", status: "answered", choice: "allow" },
      { seq: 2, key: "req-2", requestId: "req-2", tree: "live", treePath: f.live, project: "fixture", status: "expired", closedWhy: "timed out" },
      { seq: 3, key: "req-3", requestId: "req-3", tree: "gone-under-keep-branch", treePath: f.goneKeepBranch, project: "fixture", status: "answered", choice: "deny" },
    ],
  });
  if (cacheDoc) {
    writeStore(dir, "initiatives-cache.json", {
      at: 1,
      key: "the-fixture-key",
      tier: "all",
      mode: "manual",
      doc: {
        initiatives: [
          {
            id: "init_fixture",
            projects: [
              {
                name: "fixture",
                trees: [
                  { key: f.dead.toLowerCase(), path: f.dead, name: "dead", branch: "", missing: true },
                  { key: f.live.toLowerCase(), path: f.live, name: "live", branch: "live-branch", missing: false },
                ],
              },
            ],
          },
        ],
      },
    });
  }
  return dir;
}

// ---- the rule itself -----------------------------------------------------------------------------------------------

test("judgeTree: dead is the only verdict that drops, and every other verdict carries its reason", () => {
  const facts = {
    treeOnDisk: (p) => p === "/repo/.worktrees/live",
    branchLive: (p, branch) => (branch === "keep-branch" ? true : branch === "unknown-repo-branch" ? null : false),
  };
  const dead = judgeTree({ path: "/repo/.worktrees/dead", branch: "dead-branch" }, facts);
  assert.equal(dead.dead, true);
  assert.equal(dead.kind, TREE_VERDICT.DEAD);
  assert.match(dead.why, /its branch dead-branch is not in \/repo/);

  const live = judgeTree({ path: "/repo/.worktrees/live", branch: "any" }, facts);
  assert.equal(live.dead, false);
  assert.equal(live.kind, TREE_VERDICT.TREE_LIVE);

  const branch = judgeTree({ path: "/repo/.worktrees/gone", branch: "keep-branch" }, facts);
  assert.equal(branch.dead, false);
  assert.equal(branch.kind, TREE_VERDICT.BRANCH_LIVE);
  assert.match(branch.why, /still exists/);

  const noBranch = judgeTree({ path: "/repo/.worktrees/gone", branch: null }, facts);
  assert.equal(noBranch.dead, false);
  assert.equal(noBranch.kind, TREE_VERDICT.NO_BRANCH);

  const unreadable = judgeTree({ path: "/repo/.worktrees/gone", branch: "unknown-repo-branch" }, facts);
  assert.equal(unreadable.dead, false, "a git read that did not answer is never a deleted branch");
  assert.equal(unreadable.kind, TREE_VERDICT.UNREADABLE);

  const noPath = judgeTree({}, facts);
  assert.equal(noPath.dead, false);
  assert.equal(noPath.kind, TREE_VERDICT.NO_PATH);

  // a tree and a branch both missing, with no facts at all: nothing is judged
  const blind = judgeTree({ path: "/repo/.worktrees/dead", branch: "dead-branch" }, {});
  assert.equal(blind.dead, false);
  assert.equal(blind.kind, TREE_VERDICT.UNREADABLE);
});

test("the initiatives no-branch policy: only an explicit false drops a gone-path record", () => {
  const facts = {
    treeOnDisk: (p) => (p === "/repo/.worktrees/live" ? true : p === "/repo/.worktrees/unknown" ? null : false),
  };
  const gone = { path: "/repo/.worktrees/gone", branch: null };
  // No source was asked: the branch half cannot be answered, so the record is kept.
  const kept = judgeTree(gone, facts, { noBranch: NO_BRANCH_POLICY.SOURCE_OR_DEAD });
  assert.equal(kept.dead, false);
  assert.equal(kept.kind, TREE_VERDICT.NO_BRANCH);
  // Every source was asked and none named one: the gone path is the fact that decides the record.
  const dropped = judgeTree(gone, { ...facts, branchSourced: () => false }, { noBranch: NO_BRANCH_POLICY.SOURCE_OR_DEAD });
  assert.equal(dropped.dead, true);
  assert.match(dropped.why, /no cut-book entry or board row names a branch/);
  // Every other store keeps its old answer even when the fact is present: the policy is the initiatives store's.
  assert.equal(judgeTree(gone, { ...facts, branchSourced: () => false }).dead, false);
});

test("the backfill takes the branch from the cut book and a board row, and refuses a conflict", () => {
  const one = "/repo/.worktrees/one";
  const two = "/repo/.worktrees/two";
  const conflict = "/repo/.worktrees/conflict";
  const known = "/repo/.worktrees/known";
  const doc = {
    trees: {
      [one.toLowerCase()]: { path: one, branch: null, initiatives: ["init_fixture"] },
      [two.toLowerCase()]: { path: two, branch: null, initiatives: ["init_fixture"] },
      [conflict.toLowerCase()]: { path: conflict, branch: null, initiatives: ["init_fixture"] },
      [known.toLowerCase()]: { path: known, branch: "already-named", initiatives: ["init_fixture"] },
    },
  };
  const cutBook = { [`tree:${one.toLowerCase()}`]: { branch: "cut-branch" }, "branch:something": { parent: "main" } };
  const queues = [
    {
      assistantId: "assistant-1",
      doc: {
        tasks: [
          { id: 7, trees: [{ path: two, branch: "row-branch" }] },
          { id: 8, cut: { tree: conflict, branch: "first-branch" }, runAttempts: [{ tree: conflict, branch: "second-branch" }] },
        ],
      },
    },
  ];
  assert.equal(cutBookBranches(cutBook).get(one.toLowerCase()), "cut-branch", "only tree: keys are cut-book entries");
  const plan = planBranchBackfill(doc, branchSources({ cutBook, queues }));
  assert.equal(plan.filled.length, 2);
  assert.deepEqual(plan.filled.map((row) => row.branch).sort(), ["cut-branch", "row-branch"]);
  assert.equal(plan.filled.find((row) => row.path === one).source, "the cut book");
  assert.equal(plan.filled.find((row) => row.path === two).source, "board row 7 (assistant-1)");
  assert.equal(plan.unsourced.length, 1);
  assert.match(plan.unsourced[0].why, /2 different branches/);
  assert.equal(plan.next.trees[known.toLowerCase()].branch, "already-named", "a record that names a branch is not touched");
  assert.equal(doc.trees[one.toLowerCase()].branch, null, "the plan does not mutate the document");
});

test("repoDirOf: the repository is everything before the worktrees segment", () => {
  assert.equal(repoDirOf("/Projects/x/.worktrees/t"), "/Projects/x");
  assert.equal(repoDirOf("/projects/x/.worktrees/t/"), "/projects/x");
  assert.equal(repoDirOf("/Projects/x"), "/Projects/x");
  assert.equal(repoDirOf(""), null);
});

test("the store list is the five the row names, and each one declares its verdict", () => {
  const ids = SCRUB_STORES.map((store) => store.id);
  assert.deepEqual(ids, ["collisions", "initiatives", "initiatives-cache", "permissions-history", "releases"]);
  assert.equal(storeById("collisions").verdict, STORE_VERDICT.SCRUB);
  assert.equal(storeById("permissions-history").verdict, STORE_VERDICT.KEEP);
  assert.equal(storeById("initiatives-cache").verdict, STORE_VERDICT.INVALIDATE);
  assert.equal(storeById("nope"), null);
});

test("tallyKept counts the reasons, so a report can print the facts behind a keep", () => {
  const tally = tallyKept([
    { kind: "tree-live" },
    { kind: "tree-live" },
    { kind: "no-branch" },
  ]);
  assert.deepEqual(tally, { "tree-live": 2, "no-branch": 1 });
});

// ---- the acceptance: exactly the dead one is dropped ---------------------------------------------------------------

test("the acceptance: one dead tree, one live tree, one live branch - exactly the dead entry is dropped, per store", async () => {
  const f = fixtureRepo();
  const dir = fixtureState(f, { unknown: true });
  // The disk answers null for the third subject: the facts cannot decide it, so it is left alone and counted.
  const onDisk = (p) => (p === f.unknown ? null : existsSync(p));
  const plan = await planScrub({ stateDir: dir, onDisk });

  const byId = Object.fromEntries(plan.stores.map((row) => [row.id, row]));
  assert.equal(byId.collisions.ok, true, byId.collisions.error || "");
  assert.deepEqual(byId.collisions.dropped.map((row) => row.key), ["dead"]);
  assert.equal(byId.collisions.before, 4);
  assert.equal(byId.collisions.after, 3);
  // the pair with one live side is kept, and its reason names the standing tree
  const half = byId.collisions.kept.find((row) => row.key === "half-dead");
  assert.match(half.why, /still on disk/);

  assert.deepEqual(byId.initiatives.dropped.map((row) => row.key).sort(), [f.dead.toLowerCase(), f.goneWithLiveBranch.toLowerCase()].sort());
  assert.equal(byId.initiatives.before, 5);
  assert.equal(byId.initiatives.after, 3);
  // the no-branch record whose path is gone is dropped with the fact that decided it, and the record the disk
  // cannot answer for is kept and counted as unreadable rather than guessed.
  const noBranch = byId.initiatives.dropped.find((row) => row.key === f.goneWithLiveBranch.toLowerCase());
  assert.match(noBranch.why, /no cut-book entry or board row names a branch/);
  const unknown = byId.initiatives.kept.find((row) => row.key === f.unknown.toLowerCase());
  assert.equal(unknown.kind, TREE_VERDICT.UNREADABLE);
  assert.match(unknown.why, /disk could not be read/);
  assert.equal(byId.initiatives.byWhy.unreadable, 1);
  // the live path is kept with its reason, and its branch was backfilled from no source (the fixture has none).
  const live = byId.initiatives.kept.find((row) => row.key === f.live.toLowerCase());
  assert.match(live.why, /still on disk/);

  assert.deepEqual(byId.releases.dropped.map((row) => row.key), [`fixture::${f.dead}`]);
  assert.equal(byId.releases.before, 4);
  assert.equal(byId.releases.after, 3);
  const pending = byId.releases.kept.find((row) => row.key === `fixture::${f.goneWithLiveBranch}`);
  assert.match(pending.why, /nobody has answered/);

  assert.equal(byId["permissions-history"].dropped.length, 0, "an approval store is never emptied");
  assert.equal(byId["permissions-history"].verdict, STORE_VERDICT.KEEP);
  assert.equal(byId["permissions-history"].before, 3);
  assert.equal(byId["permissions-history"].after, 3);

  assert.equal(byId["initiatives-cache"].dropped.length, 1);
  assert.equal(byId["initiatives-cache"].verdict, STORE_VERDICT.INVALIDATE);
  assert.equal(byId["initiatives-cache"].next, null, "a memo is removed, never edited");
});

test("the tool writes a branch from the cut book, then answers the same rule with it", async () => {
  const f = fixtureRepo();
  const dir = fixtureState(f);
  // The no-branch record's path is gone, and the cut book names the branch that still exists. The backfill writes
  // that branch into the record, so the normal branch half keeps it; without the source it would be dropped.
  writeStore(dir, CUT_BOOK_FILE, {
    [`tree:${f.goneWithLiveBranch.toLowerCase()}`]: { parent: "main", branch: "keep-branch", tree: f.goneWithLiveBranch },
  });
  const plan = await planScrub({ stateDir: dir });
  const row = plan.stores.find((store) => store.id === "initiatives");
  assert.equal(row.backfill.filled.length, 1);
  assert.equal(row.backfill.filled[0].branch, "keep-branch");
  assert.equal(row.backfill.filled[0].source, "the cut book");
  assert.deepEqual(row.dropped.map((drop) => drop.key), [f.dead.toLowerCase()]);
  assert.equal(row.after, 3, "the backfilled live branch keeps its record, the dead one still goes");
  assert.match(row.kept.find((keep) => keep.key === f.goneWithLiveBranch.toLowerCase()).why, /still exists/);

  // `--no-backfill` is the old answer: the no-branch record is kept and counted, and the plan says it is unsourced.
  const blind = await planScrub({ stateDir: dir, backfill: false });
  const plain = blind.stores.find((store) => store.id === "initiatives");
  assert.equal(plain.backfill, null);
  assert.equal(plain.dropped.length, 1);
  assert.match(plain.kept.find((keep) => keep.key === f.goneWithLiveBranch.toLowerCase()).why, /names no branch/);
});

test("the counts are per store: a record count is never compared with a tree-row count", async () => {
  const f = fixtureRepo();
  const dir = fixtureState(f);
  const plan = await planScrub({ stateDir: dir });
  const units = new Map(plan.stores.map((row) => [row.id, row.unit]));
  assert.equal(units.get("collisions"), "records");
  assert.equal(units.get("initiatives"), "tree records");
  assert.equal(units.get("releases"), "requests");
  assert.equal(units.get("permissions-history"), "entries");
  assert.equal(units.get("initiatives-cache"), "tree rows");
  // totals add the three scrub stores plus the kept store; a memo is not a count of records
  assert.equal(plan.totals.dropped, 4);
});

// ---- the write, the backup, the read-back --------------------------------------------------------------------------

test("apply writes the drop, backs the file up, and the read-back is the proof", async () => {
  const f = fixtureRepo();
  const dir = fixtureState(f);
  const plan = await planScrub({ stateDir: dir });
  const out = await applyScrub(plan, { apply: true, now: new Date("2026-12-18T06:00:00.000Z") });
  assert.equal(out.apply, true);
  assert.ok(out.auditFile && existsSync(out.auditFile), "the audit is written beside the backups");

  const collisions = readJson(path.join(dir, "collisions.json"));
  assert.deepEqual(collisions.doc.records.map((rec) => rec.key), ["live", "branch-live", "half-dead"]);
  const initiatives = readJson(path.join(dir, "initiatives.json"));
  assert.equal(Object.keys(initiatives.doc.trees).length, 2);
  assert.equal(initiatives.doc.trees[f.dead.toLowerCase()], undefined);
  assert.equal(initiatives.doc.initiatives.length, 1, "the initiative itself is not touched");
  const releases = readJson(path.join(dir, "releases.json"));
  assert.equal(Object.keys(releases.doc.requests).length, 3);
  assert.ok(releases.doc.requests[`fixture::${f.goneWithLiveBranch}`], "the pending ask survives");
  const permissions = readJson(path.join(dir, "permissions-history.json"));
  assert.equal(permissions.doc.entries.length, 3, "every approval survives");
  assert.equal(existsSync(path.join(dir, "initiatives-cache.json")), false, "the memo is removed");

  // every written file carries a short-stamp backup beside it
  for (const file of ["collisions.json", "initiatives.json", "releases.json"]) {
    const backupDir = path.join(dir, "backups");
    const names = existsSync(backupDir)
      ? readFileSync(path.join(dir, "backups", `${file}.20261218-0600`), "utf8")
      : null;
    assert.ok(names, `backups/${file}.20261218-0600 exists`);
  }

  // the read-back agrees with the plan, and a second pass drops nothing
  const again = await planScrub({ stateDir: dir });
  const byId = Object.fromEntries(again.stores.map((row) => [row.id, row]));
  assert.equal(byId.collisions.dropped.length, 0);
  assert.equal(byId.initiatives.dropped.length, 0);
  assert.equal(byId.releases.dropped.length, 0);
  assert.equal(byId["initiatives-cache"].dropped.length, 0, "the memo is gone, so there is nothing to invalidate");
  assert.equal(byId["initiatives-cache"].found, false);
});

test("a dry run writes nothing, not even a backup", async () => {
  const f = fixtureRepo();
  const dir = fixtureState(f);
  const before = readFileSync(path.join(dir, "collisions.json"), "utf8");
  const plan = await planScrub({ stateDir: dir });
  const out = await applyScrub(plan, { apply: false });
  assert.equal(out.apply, false);
  assert.equal(readFileSync(path.join(dir, "collisions.json"), "utf8"), before);
  assert.equal(existsSync(path.join(dir, "backups")), false);
  assert.match(formatPlan(plan), /releases\.json\s+scrub/);
});

// ---- fail closed ---------------------------------------------------------------------------------------------------

test("a repository git cannot read drops nothing: a failed read is not a deleted branch", async () => {
  const f = fixtureRepo();
  const dir = fixtureState(f);
  const refs = [];
  for (const store of SCRUB_STORES) {
    const doc = readJson(path.join(dir, store.file));
    if (doc.ok) refs.push(...store.refs(doc.doc));
  }
  const failed = await makeFacts(refs, { run: async () => ({ ok: false, out: "", error: "fatal: not a git repository" }) });
  assert.equal(failed.unreadable.length > 0, true);
  assert.equal(failed.facts.branchLive(f.dead, "dead-branch"), null);

  const plan = await planScrub({ stateDir: dir, run: async () => ({ ok: false, out: "", error: "fatal: not a git repository" }), backfill: false });
  const byId = Object.fromEntries(plan.stores.map((row) => [row.id, row]));
  assert.equal(byId.collisions.dropped.length, 0);
  assert.equal(byId.initiatives.dropped.length, 0);
  assert.equal(byId.releases.dropped.length, 0);
  const unjudged = byId.collisions.kept.filter((row) => row.kind === TREE_VERDICT.UNREADABLE);
  assert.equal(unjudged.length > 0, true);
});

test("a store file that is not there is named, not invented, and one --store leaves the rest alone", async () => {
  const f = fixtureRepo();
  const dir = scratch("empty-state");
  const plan = await planScrub({ stateDir: dir, only: "collisions" });
  assert.equal(plan.stores.length, 1);
  assert.equal(plan.stores[0].ok, false);
  assert.match(plan.stores[0].error, /not there/);
  assert.match(formatPlan(plan), /collisions\.json: the file is not there - nothing written/);

  const full = fixtureState(f);
  const one = await planScrub({ stateDir: full, only: "releases" });
  assert.deepEqual(one.stores.map((row) => row.id), ["releases"]);
  await assert.rejects(() => planScrub({ stateDir: full, only: "nope" }), /no store has the id/);
});

// ---- the stores' own pass: the same rule, driven by the class that holds the document in memory --------------------

/** The facts the panel's slow pass builds: one `for-each-ref` answer per repository, both ref spaces. */
function factsFromGit(repo) {
  const out = git(repo, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"]);
  return factsFromRepos(new Map([[repo.toLowerCase(), branchesFromRefs(out)]]));
}

test("CollisionBook.forgetDead drops the both-dead pair, keeps the half-live one, and writes the drop", () => {
  const f = fixtureRepo();
  const dir = scratch("book");
  const file = writeStore(dir, "collisions.json", {
    version: 1,
    savedAt: "2026-12-18T00:00:00.000Z",
    records: [
      { key: "dead", project: "fixture", a: { path: f.dead, branch: "dead-branch" }, b: { path: f.dead, branch: "dead-branch-2" } },
      { key: "live", project: "fixture", a: { path: f.live, branch: "live-branch" }, b: { path: f.live, branch: "live-branch" } },
      { key: "half", project: "fixture", a: { path: f.dead, branch: "dead-branch" }, b: { path: f.live, branch: "live-branch" } },
    ],
  });
  const book = new CollisionBook({ file });
  const out = book.forgetDead({ facts: factsFromGit(f.repo) });
  // The book RE-KEYS a record on load (`keyTodayFor`), so the dropped key is the book's own, not the fixture's word;
  // the paths are what identify the pair across that rename.
  assert.equal(out.dropped.length, 1);
  assert.match(out.dropped[0].key, /\.worktrees\/dead/);
  const left = book.all().map((rec) => [rec.a?.path, rec.b?.path].sort().join(" | "));
  assert.equal(left.length, 2);
  assert.equal(left.some((pair) => pair === [f.dead, f.dead].sort().join(" | ")), false);
  assert.equal(left.some((pair) => pair === [f.dead, f.live].sort().join(" | ")), true);
  const onDisk = readJson(file).doc.records.map((rec) => [rec.a?.path, rec.b?.path].sort().join(" | "));
  assert.equal(onDisk.length, 2);
  assert.equal(onDisk.some((pair) => pair === [f.dead, f.dead].sort().join(" | ")), false);

  // no facts: nothing is judged, nothing is written
  const again = new CollisionBook({ file });
  const blind = again.forgetDead({ facts: null });
  assert.equal(blind.dropped.length, 0);
  assert.match(blind.refused, /no liveness facts/);
  assert.equal(again.all().length, 2);
});

test("ReleaseRequests.forgetDead drops a settled request for a dead tree and keeps a pending ask", () => {
  const f = fixtureRepo();
  const dir = scratch("releases");
  const file = writeStore(dir, "releases.json", {
    version: 1,
    requests: {
      [`fixture::${f.dead}`]: { project: "fixture", path: f.dead, branch: "dead-branch", state: "removed", outcome: "removed" },
      [`fixture::${f.live}`]: { project: "fixture", path: f.live, branch: "live-branch", state: "removed", outcome: "removed" },
      [`fixture::${f.goneWithLiveBranch}`]: { project: "fixture", path: f.goneWithLiveBranch, branch: "dead-branch", state: "requested" },
    },
  });
  const store = new ReleaseRequests({ file });
  const out = store.forgetDead({ facts: factsFromGit(f.repo) });
  assert.deepEqual(out.dropped.map((row) => row.key), [`fixture::${f.dead}`]);
  assert.equal(store.size, 2);
  const onDisk = readJson(file).doc.requests;
  assert.equal(onDisk[`fixture::${f.dead}`], undefined);
  assert.ok(onDisk[`fixture::${f.goneWithLiveBranch}`], "a pending ask is never dropped");
});

test("Initiatives.forgetDeadTrees drops the dead attachment and leaves the tree on disk and the unlanded branch", () => {
  const f = fixtureRepo();
  const dir = scratch("initiatives");
  const file = writeStore(dir, "initiatives.json", {
    version: 1,
    savedAt: "2026-12-18T00:00:00.000Z",
    initiatives: [{ id: "init_fixture", title: "the fixture", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" }],
    trees: {
      [f.dead.toLowerCase()]: { path: f.dead, branch: "dead-branch", initiatives: ["init_fixture"] },
      [f.live.toLowerCase()]: { path: f.live, branch: "live-branch", initiatives: ["init_fixture"] },
      [f.goneKeepBranch.toLowerCase()]: { path: f.goneKeepBranch, branch: "keep-branch", initiatives: ["init_fixture"] },
      [f.goneWithLiveBranch.toLowerCase()]: { path: f.goneWithLiveBranch, branch: null, initiatives: ["init_fixture"] },
    },
  });
  const store = new Initiatives({ file });
  const out = store.forgetDeadTrees({ facts: factsFromGit(f.repo) });
  assert.deepEqual(out.dropped.map((row) => row.key), [f.dead.toLowerCase()]);
  assert.equal(store.doc.trees[f.dead.toLowerCase()], undefined);
  assert.ok(store.doc.trees[f.goneKeepBranch.toLowerCase()], "a branch that still exists keeps its tree");
  assert.equal(store.forTree(f.dead).length, 0);
  const onDisk = readJson(file).doc;
  assert.deepEqual(Object.keys(onDisk.trees).sort(), [f.goneKeepBranch.toLowerCase(), f.goneWithLiveBranch.toLowerCase(), f.live.toLowerCase()].sort());
  assert.equal(onDisk.initiatives.length, 1);

  // THE TOOL'S FACT, THE SAME PLAN. When the caller has asked every source and none names a branch for the gone
  // path, the no-branch record is dead: `branchSourced` is the one extra fact that decides it, and no directory name
  // is read to get there.
  const second = new Initiatives({ file });
  const sourced = { ...factsFromGit(f.repo), branchSourced: (p) => p !== f.goneWithLiveBranch };
  const dead = second.forgetDeadTrees({ facts: sourced, save: false });
  assert.deepEqual(dead.dropped.map((row) => row.key), [f.goneWithLiveBranch.toLowerCase()]);
  assert.match(dead.dropped[0].why, /no cut-book entry or board row names a branch/);
});
