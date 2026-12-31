// THE PRUNING POLICY AND ITS ACT, on throwaway repositories and a throwaway state directory (queue row 1646).
//
// The fixture is built to make every gate reachable in one repo, and the assertions are on the artefacts, not on the
// tool's own summary: the directory that is gone, the branch that is still there, the refused rows named by path and
// reason, the idempotent second dry run, and the ledger file's own keys before and after.
//
// The two refusals the brief asks to be proved BY NAME are the live-run directory and the open-row directory:
//
//   live-run   a done row names it, the branch is merged, the copy is clean, and a job in `running` holds it
//   open-row   a `parked` (non-terminal) row names it, and the branch is merged too
//
// Both must appear in `refused` (or `kept`) with their own path and a sentence that names the gate, and both must
// still be standing on disk when the apply is done.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { configureRepo, git, GIT_TEST_ENV } from "../tools/panel-testkit.mjs";
import {
  applyLedgerPlan,
  censusCounts,
  makeRunner,
  mergedProof,
  parseWorktreeList,
  planLedger,
  pruneTrees,
  readQueues,
  runLine,
  RUN_STATE,
  treeVerdict,
  VERDICT,
} from "../lib/worktree-prune.js";
import { prune } from "../tools/worktree-prune.mjs";
import { allowVerdict, mintAllow } from "../lib/prune-allow.js";

const slash = (p) => String(p).replace(/\\/g, "/");
const NOW = new Date("2026-12-30T18:00:00.000Z");
const OLD = { GIT_AUTHOR_DATE: "2026-12-20T09:00:00-05:00", GIT_COMMITTER_DATE: "2026-12-20T09:00:00-05:00" };

const roots = [];
function scratch(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wtgui-prune-${prefix}-`));
  roots.push(dir);
  return dir;
}
test.after(() => {
  for (const dir of roots) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* a held directory left on disk is the OS's problem, not the suite's */
    }
  }
});

function commit(repo, file, text, message, dates = OLD) {
  const full = path.join(repo, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
  git(repo, ["add", "--", file]);
  git(repo, ["commit", "-q", "-m", message], dates ? { env: { ...GIT_TEST_ENV, ...dates } } : undefined);
}

function initRepo() {
  const repo = scratch("repo");
  git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  commit(repo, "README.md", "the fixture\n", "the first commit");
  return repo;
}

/** A tree cut from main, one commit, and (when `merge`) main fast-forwarded onto its tip. */
function addTree(repo, name, { merge = false } = {}) {
  const tree = path.join(repo, ".worktrees", name);
  git(repo, ["worktree", "add", "-q", "-b", `wtgui/${name}`, tree, "main"]);
  commit(tree, `${name}.txt`, `${name}\n`, `work in ${name}`);
  if (merge) git(repo, ["merge", "-q", "--ff-only", `wtgui/${name}`]);
  return slash(tree);
}

function stateFixture(rows, jobs, ledger, waves = { version: 1, byInitiative: {} }) {
  const state = scratch("state");
  const owner = path.join(state, "assistants", "assistant-x");
  mkdirSync(owner, { recursive: true });
  writeFileSync(path.join(owner, "queue.json"), `${JSON.stringify({ version: 1, nextId: 99, tasks: rows }, null, 2)}\n`, "utf8");
  writeFileSync(path.join(state, "jobs.json"), `${JSON.stringify({ version: 1, jobs }, null, 2)}\n`, "utf8");
  writeFileSync(path.join(state, "tree-names.json"), `${JSON.stringify({ version: 1, savedAt: NOW.toISOString(), trees: ledger }, null, 2)}\n`, "utf8");
  writeFileSync(path.join(state, "waves.json"), `${JSON.stringify(waves, null, 2)}\n`, "utf8");
  writeFileSync(path.join(state, "branch-parents.json"), `${JSON.stringify({}, null, 2)}\n`, "utf8");
  return state;
}

/** The fixture repo and state, with one tree per gate. */
function fixture() {
  const repo = initRepo();
  const reap = addTree(repo, "reapMe-a1b2c3", { merge: true });
  const live = addTree(repo, "liveRun-b1b2c3", { merge: true });
  const open = addTree(repo, "openRow-c1b2c3", { merge: true });
  const dirty = addTree(repo, "dirtyOne-d1b2c3", { merge: true });
  const unmerged = addTree(repo, "notMerged-e1b2c3", { merge: false });
  writeFileSync(path.join(dirty, "uncommitted.txt"), "the only copy\n", "utf8");
  const project = path.basename(repo);
  const rows = [
    { id: 1, state: "done", worktree: reap, doneAt: "2026-12-29T10:00:00.000Z" },
    { id: 2, state: "done", worktree: live },
    { id: 3, state: "parked", worktree: open },
    { id: 4, state: "done", worktree: dirty },
    { id: 5, state: "done", worktree: unmerged },
  ];
  const jobs = [{ id: "job-live-1", status: "running", cwd: live, worktreePath: live, thread: "wtgui-live-run-b1b2c3" }];
  const ledger = {
    [`${project}::a1b2c3`]: { dir: "reapMe-a1b2c3", branch: "wtgui/reapMe-a1b2c3", tag: "a1b2c3", at: "2026-12-20T09:00:00.000Z", cut: true, renamedAt: "2026-12-20T09:05:00.000Z" },
    [`${project}::b1b2c3`]: { dir: "liveRun-b1b2c3", branch: "wtgui/liveRun-b1b2c3", tag: "b1b2c3", at: "2026-12-20T09:00:00.000Z", cut: true, renamedAt: "2026-12-20T09:05:00.000Z" },
    [`${project}::c1b2c3`]: { dir: "openRow-c1b2c3", branch: "wtgui/openRow-c1b2c3", tag: "c1b2c3", at: "2026-12-20T09:00:00.000Z", cut: true, renamedAt: "2026-12-20T09:05:00.000Z" },
    [`${project}::d1b2c3`]: { dir: "dirtyOne-d1b2c3", branch: "wtgui/dirtyOne-d1b2c3", tag: "d1b2c3", at: "2026-12-20T09:00:00.000Z", cut: true, renamedAt: "2026-12-20T09:05:00.000Z" },
    [`${project}::e1b2c3`]: { dir: "notMerged-e1b2c3", branch: "wtgui/notMerged-e1b2c3", tag: "e1b2c3", at: "2026-12-20T09:00:00.000Z", cut: true, renamedAt: "2026-12-20T09:05:00.000Z" },
    [`${project}::9f9f9f`]: { dir: "goneLong-9f9f9f", branch: "wtgui/goneLong-9f9f9f", tag: "9f9f9f", at: "2026-11-01T09:00:00.000Z", cut: true },
    [`${project}::8e8e8e`]: { dir: "keepBranch-8e8e8e", branch: "wtgui/keepBranch-8e8e8e", tag: "8e8e8e", at: "2026-11-01T09:00:00.000Z", cut: true, renamedAt: "2026-11-01T09:05:00.000Z" },
    [`${project}::7d7d7d`]: { dir: "freshCut-7d7d7d", branch: "wtgui/freshCut-7d7d7d", tag: "7d7d7d", at: "2026-12-30T17:30:00.000Z", cut: true },
    [`${project}::6c6c6c`]: { dir: "waveHeld-6c6c6c", branch: null, tag: "6c6c6c", at: "2026-11-01T09:00:00.000Z", cut: true, renamedAt: "2026-11-01T09:05:00.000Z" },
    [`${project}::path:${slash(path.join(os.tmpdir(), "wag-verify-landing-abc123"))}`]: { dir: slash(path.join(os.tmpdir(), "wag-verify-landing-abc123")), branch: null, tag: null, at: "2026-12-30T17:50:00.000Z", cut: false },
  };
  const waves = { version: 1, byInitiative: { init_x: [{ id: "wave_x", title: "a wave that names waveHeld-6c6c6c", history: [] }] } };
  const state = stateFixture(rows, jobs, ledger, waves);
  // the keepBranch entry's branch is alive in the repo, though no tree carries it
  git(repo, ["branch", "wtgui/keepBranch-8e8e8e", "main"]);
  return { repo: slash(repo), state: slash(state), project, trees: { reap, live, open, dirty, unmerged }, ledgerFile: path.join(state, "tree-names.json") };
}

const run = makeRunner();

// THE READER'S GRANT (queue row 1729). An apply acts only on one, so every fixture apply below carries a real minted
// document rather than a boolean flag. The refusals (no grant, a grant an assistant minted, an expired one, a spent one,
// a grant that does not name the path) are proved in test/worktree-prune-allow.test.js.
function grantFor(paths = [], keys = [], at = NOW) {
  const minted = mintAllow({ paths, keys, now: at, ttlMs: 30 * 60 * 1000 });
  assert.ok(minted.ok, minted.why);
  return allowVerdict({ allow: { ok: true, doc: minted.doc, file: "fixture-grant" }, due: paths.map((p) => ({ path: p })), ledgerDue: keys.map((k) => ({ key: k })), now: at });
}

// ---- the pure decisions -------------------------------------------------------------------------------------------

test("parseWorktreeList reads branch, tip, lock and a detached tree", () => {
  const rows = parseWorktreeList(
    [
      "worktree repo",
      "HEAD 1111111111111111111111111111111111111111",
      "branch refs/heads/main",
      "",
      "worktree repo/.worktrees/one",
      "HEAD 2222222222222222222222222222222222222222",
      "branch refs/heads/wtgui/one-abcdef",
      "",
      "worktree repo/.worktrees/two",
      "HEAD 3333333333333333333333333333333333333333",
      "detached",
      "",
    ].join("\n"),
  );
  assert.equal(rows.length, 3);
  assert.equal(rows[1].branch, "wtgui/one-abcdef");
  assert.equal(rows[2].detached, true);
});

// ---- the tree decision, rule by rule ------------------------------------------------------------------------------

const tree = (p = "p/.worktrees/t-abc123", branch = "wtgui/t-abc123") => ({ path: p, branch, head: "a".repeat(40), locked: false });
const clean = { ok: true, dirty: 0, paths: [] };
const merged = { merged: true, via: "ancestor", why: "tip is an ancestor of main" };
const done = { done: [{ id: 7, state: "done" }], open: [] };

test("the primary checkout is never a candidate", () => {
  const got = treeVerdict({ tree: tree("p"), primary: "p", rows: done, merged, status: clean });
  assert.equal(got.verdict, VERDICT.KEEP);
  assert.match(got.why, /primary checkout/);
});

test("a live run keeps its tree by name and status", () => {
  const got = treeVerdict({ tree: tree(), rows: done, merged, status: clean, liveJob: { id: "job-1", status: "running" } });
  assert.equal(got.verdict, VERDICT.KEEP);
  assert.match(got.why, /live run holds it \(job-1, running\)/);
});

test("an OPEN queue row outranks a finished one", () => {
  const got = treeVerdict({ tree: tree(), rows: { done, open: [{ id: 12, state: "parked" }] }, merged, status: clean });
  assert.equal(got.verdict, VERDICT.KEEP);
  assert.match(got.why, /open queue row #12 \(parked\)/);
});

test("no finished row is no reason to reap", () => {
  const got = treeVerdict({ tree: tree(), rows: { done: [], open: [] }, merged, status: clean });
  assert.equal(got.verdict, VERDICT.KEEP);
  assert.match(got.why, /no finished queue row/);
});

test("a live child keeps its parent standing", () => {
  const got = treeVerdict({ tree: tree(), rows: done, merged, status: clean, liveChildren: [{ path: "p/.worktrees/child-abc123" }] });
  assert.equal(got.verdict, VERDICT.KEEP);
  assert.match(got.why, /children still stand/);
});

test("an unproved branch is kept with the proof's own sentence", () => {
  const got = treeVerdict({ tree: tree(), rows: done, merged: { merged: false, why: "not an ancestor of main" }, status: clean });
  assert.equal(got.verdict, VERDICT.KEEP);
  assert.match(got.why, /not proved merged: not an ancestor of main/);
});

test("a dirty copy keeps its tree, because those files are the only copy", () => {
  const got = treeVerdict({ tree: tree(), rows: done, merged, status: { ok: true, dirty: 2, paths: ["a", "b"] } });
  assert.equal(got.verdict, VERDICT.KEEP);
  assert.match(got.why, /working copy dirty \(2 path\(s\)/);
});

test("a tree carrying submodules is kept before the merged read, because git refuses the removal", () => {
  const got = treeVerdict({ tree: tree(), rows: done, merged, status: clean, submodules: true });
  assert.equal(got.verdict, VERDICT.KEEP);
  assert.match(got.why, /carries submodules/);
});

test("every gate passed reads REAP with all three facts in the sentence", () => {
  const got = treeVerdict({ tree: tree(), rows: done, merged, status: clean });
  assert.equal(got.verdict, VERDICT.REAP);
  assert.match(got.why, /merged by ancestor/);
  assert.match(got.why, /row #7 is done/);
  assert.match(got.why, /no live run holds it/);
});

// ---- the ledger decision, rule by rule -----------------------------------------------------------------------------

const entry = (key, record) => ({ key, project: key.split("::")[0], tag: record.tag ?? null, dir: record.dir, branch: record.branch ?? null, record: { ...record, key } });

test("a ledger entry is kept for every subject that names it", () => {
  const now = NOW;
  const entries = [
    entry("p::aaaaaa", { dir: "liveTree-aaaaaa", branch: "wtgui/liveTree-aaaaaa", at: "2026-01-01T00:00:00.000Z" }),
    entry("p::bbbbbb", { dir: "openTree-bbbbbb", branch: "wtgui/openTree-bbbbbb", at: "2026-01-01T00:00:00.000Z" }),
    entry("p::cccccc", { dir: "jobTree-cccccc", branch: "wtgui/jobTree-cccccc", at: "2026-01-01T00:00:00.000Z" }),
    entry("p::dddddd", { dir: "waveTree-dddddd", branch: null, at: "2026-01-01T00:00:00.000Z" }),
    entry("p::eeeeee", { dir: "branchTree-eeeeee", branch: "wtgui/branchTree-eeeeee", at: "2026-01-01T00:00:00.000Z" }),
    entry("p::ffffff", { dir: "freshTree-ffffff", branch: "wtgui/freshTree-ffffff", at: "2026-12-30T17:30:00.000Z" }),
  ];
  const plan = planLedger({
    entries,
    liveTokens: new Set(["livetree-aaaaaa"]),
    openRowTokens: new Set(["opentree-bbbbbb"]),
    liveJobTokens: new Set(["jobtree-cccccc"]),
    waveTextValue: "a wave that names waveTree-dddddd",
    branchesByProject: new Map([["p", new Set(["wtgui/branchTree-eeeeee"])]]),
    projectPaths: new Map(),
    now,
    tempRoot: path.join(os.tmpdir(), "not-this"),
  });
  const kept = new Map(plan.kept.map((k) => [k.key, k.kind]));
  assert.equal(kept.get("p::aaaaaa"), "live-tree");
  assert.equal(kept.get("p::bbbbbb"), "open-row");
  assert.equal(kept.get("p::cccccc"), "live-job");
  assert.equal(kept.get("p::dddddd"), "wave");
  assert.equal(kept.get("p::eeeeee"), "branch");
  assert.equal(kept.get("p::ffffff"), "fresh");
  assert.equal(plan.due.length, 0);
});

test("an entry nothing names is due, and a temp-subject entry needs no age", () => {
  const now = NOW;
  const old = entry("p::111111", { dir: "gone-111111", branch: "wtgui/gone-111111", at: "2026-11-01T00:00:00.000Z" });
  const temp = entry("p::path:temp/wag-verify-landing-abc123", { dir: "temp/wag-verify-landing-abc123", branch: null, at: "2026-12-30T17:55:00.000Z" });
  const plan = planLedger({ entries: [old, temp], projectPaths: new Map(), branchesByProject: new Map([["p", new Set()]]), now, tempRoot: "temp" });
  assert.equal(plan.due.length, 2);
  assert.equal(plan.due[0].key, "p::111111");
  assert.match(plan.due[1].why, /landing-box leftover/);
});

test("a project git could not answer for keeps its entries", () => {
  const plan = planLedger({
    entries: [entry("q::222222", { dir: "gone-222222", branch: "wtgui/gone-222222", at: "2026-11-01T00:00:00.000Z" })],
    projectPaths: new Map(),
    branchesByProject: new Map(),
    now: NOW,
  });
  assert.equal(plan.due.length, 0);
  assert.match(plan.kept[0].why, /git could not be read/);
});

// ---- the run, the apply, the idempotent second dry run, the ledger -------------------------------------------------

test("the dry run names what it would reap; the apply reaps only that; live and open trees are refused by name", async () => {
  const f = fixture();
  const dry = await pruneTrees({ repo: f.repo, stateDir: f.state, projects: [{ name: f.project, path: f.repo }], rows: readQueues(f.state), jobs: [{ id: "job-live-1", status: "running", cwd: f.trees.live }], panel: null, book: [], ownPaths: [scratch("own")], apply: false, now: NOW, run, log: () => {} });
  const duePaths = dry.due.map((r) => r.path).sort();
  assert.deepEqual(duePaths, [f.trees.reap].map(slash).sort(), `only the reap tree should be due, got ${JSON.stringify(duePaths)}`);
  assert.equal(existsSync(f.trees.open), true);
  assert.equal(existsSync(f.trees.live), true);

  const applied = await pruneTrees({ repo: f.repo, stateDir: f.state, projects: [{ name: f.project, path: f.repo }], rows: readQueues(f.state), jobs: [{ id: "job-live-1", status: "running", cwd: f.trees.live }], panel: null, book: [], ownPaths: [scratch("own")], apply: true, allow: grantFor([f.trees.reap]), now: NOW, run, log: () => {} });
  assert.equal(applied.removed.length, 1);
  assert.equal(slash(applied.removed[0].path), slash(f.trees.reap));
  assert.equal(existsSync(f.trees.reap), false, "the due directory is gone");
  const listed = git(f.repo, ["worktree", "list", "--porcelain"]);
  assert.ok(!slash(listed).includes(slash(f.trees.reap)), "git no longer registers it");
  const branches = git(f.repo, ["branch", "--format=%(refname:short)"]);
  assert.ok(branches.includes(`wtgui/reapMe-a1b2c3`), "the branch is left in place by design");

  const refused = new Map(applied.refused.map((r) => [slash(r.path), r.why]));
  const kept = new Map(applied.kept.map((k) => [slash(k.path), k.why]));
  const liveWhy = refused.get(slash(f.trees.live)) || kept.get(slash(f.trees.live));
  assert.ok(liveWhy, "the live-run directory is refused by name");
  assert.match(String(liveWhy), /live run holds it \(job-live-1, running\)/);
  const openWhy = refused.get(slash(f.trees.open)) || kept.get(slash(f.trees.open));
  assert.ok(openWhy, "the open-row directory is refused by name");
  assert.match(String(openWhy), /open queue row #3 \(parked\)/);
  assert.equal(existsSync(f.trees.open), true);
  assert.equal(existsSync(f.trees.live), true);

  const second = await pruneTrees({ repo: f.repo, stateDir: f.state, projects: [{ name: f.project, path: f.repo }], rows: readQueues(f.state), jobs: [{ id: "job-live-1", status: "running", cwd: f.trees.live }], panel: null, book: [], ownPaths: [scratch("own")], apply: false, now: NOW, run, log: () => {} });
  assert.equal(second.due.length, 0, "a second dry run reaps nothing new");
});

test("the whole tool drops only unsupported ledger entries, keeps every named one, and is idempotent", async () => {
  const f = fixture();
  const first = await prune({ repo: f.repo, stateDir: f.state, trees: true, ledger: true, apply: true, allow: grantFor([f.trees.reap], [`${f.project}::9f9f9f`, `${f.project}::path:${slash(path.join(os.tmpdir(), "wag-verify-landing-abc123"))}`]), panel: false, roots: [], freshHours: 24, now: NOW, ownPaths: [scratch("own")], run, log: () => {} });
  assert.equal(first.trees.removed.length, 1);
  assert.equal(first.ledger.due.length, 2, "two entries are unsupported: a missing directory with no branch, and a landing-box leftover");
  assert.deepEqual(first.ledger.due.map((d) => d.key).sort(), [`${f.project}::9f9f9f`, `${f.project}::path:${slash(path.join(os.tmpdir(), "wag-verify-landing-abc123"))}`].sort());
  assert.ok(first.ledger.applied && first.ledger.applied.ok);

  const ledger = JSON.parse(readFileSync(f.ledgerFile, "utf8"));
  assert.ok(!ledger.trees[`${f.project}::9f9f9f`], "the unsupported entry is gone");
  for (const key of [`${f.project}::a1b2c3`, `${f.project}::b1b2c3`, `${f.project}::c1b2c3`, `${f.project}::8e8e8e`, `${f.project}::7d7d7d`, `${f.project}::6c6c6c`]) {
    assert.ok(ledger.trees[key], `${key} is kept`);
  }
  assert.ok(!ledger.trees[`${f.project}::path:${slash(path.join(os.tmpdir(), "wag-verify-landing-abc123"))}`], "a temp-subject entry is dropped");

  const backups = path.join(f.state, "backups");
  assert.ok(existsSync(backups), "a backup directory exists");
  const names = readdirSync(backups);
  assert.ok(names.some((n) => /^tree-names\.json\.\d{8}-\d{4}(-2)?$/.test(n)), `a short-stamp backup exists, saw ${JSON.stringify(names)}`);
  assert.ok(names.every((n) => !/[0-9]{11,}/.test(n)), "no long digit run in a backup name");

  const second = await prune({ repo: f.repo, stateDir: f.state, trees: true, ledger: true, apply: false, panel: false, roots: [], freshHours: 24, now: NOW, ownPaths: [scratch("own")], run, log: () => {} });
  assert.equal(second.trees.due.length, 0, "no tree is due on the second dry run");
  assert.equal(second.ledger.due.length, 0, "no ledger entry is due on the second dry run");
  assert.equal(second.counts.entries, Object.keys(ledger.trees).length);
});

// ---- a command that could not run is not a command that failed (queue row 1706) -------------------------------------
//
// The defect: a spawn failure's STRING code (`ENOENT`) was read as an exit code of 1, so "this never started" printed
// as "this ran and failed" - and `git merge-base --is-ancestor` reads exit 1 as its own "not an ancestor" answer, so
// a broken tool was quoted as a measured verdict. Three states now: RAN AND PASSED, RAN AND FAILED with the process's
// real exit code, and COULD NOT RUN with the spawn error and no code claimed.

/** A runner whose git answers everything except one subcommand, which either never starts (a missing binary) or runs
 *  and exits `code` in a real process. Everything else is the real git, so the fixture reaches the leg under test. */
function plantedRunner({ subcommand, code = null }) {
  const spawn = (command, args, options, cb) => {
    if (args.includes(subcommand)) {
      if (code === null) {
        // execFile's own shape for a binary that is not on PATH: a STRING code and no exit code at all.
        cb(Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT", errno: -4058 }), "", "");
        return;
      }
      execFile(process.execPath, ["-e", `process.exit(${code})`], options, cb);
      return;
    }
    execFile(command, args, options, cb);
  };
  return makeRunner({ spawn });
}

test("the runner separates the three ends, and claims no exit code for a command that never started", async () => {
  const run0 = makeRunner();
  const cwd = scratch("cwd");

  const missing = await run0(cwd, ["--version"], { command: "wtgui-no-such-binary-1706" });
  assert.equal(missing.state, RUN_STATE.COULD_NOT_RUN);
  assert.equal(missing.code, null, "a command that never started has no exit code");
  assert.equal(missing.ok, false);
  assert.equal(missing.spawnError, "ENOENT");
  const missingLine = runLine(missing);
  assert.match(missingLine, /COULD NOT RUN/);
  assert.match(missingLine, /spawn ENOENT/);
  assert.doesNotMatch(missingLine, /exit \d/, `no exit code may be claimed: ${missingLine}`);

  const three = await run0(cwd, ["-e", "process.exit(3)"], { command: process.execPath });
  assert.equal(three.state, RUN_STATE.FAILED);
  assert.equal(three.code, 3, "the exit code is the process's own");
  assert.match(runLine(three), /RAN AND FAILED \(exit 3\)/);

  const pass = await run0(cwd, ["-e", "process.exit(0)"], { command: process.execPath });
  assert.equal(pass.state, RUN_STATE.PASSED);
  assert.equal(pass.code, 0);
  assert.match(runLine(pass), /RAN AND PASSED/);

  // A child killed by a signal leaves no exit code either: the classification reads the error, never a guess.
  const signalled = makeRunner({
    spawn: (command, args, options, cb) => cb(Object.assign(new Error("the child was killed"), { code: null, killed: true, signal: "SIGTERM" }), "", ""),
  });
  const killed = await signalled(cwd, ["worktree", "list"]);
  assert.equal(killed.state, RUN_STATE.COULD_NOT_RUN);
  assert.equal(killed.code, null);
  const killedLine = runLine(killed);
  assert.match(killedLine, /killed by signal SIGTERM/);
  assert.doesNotMatch(killedLine, /exit \d/);
});

test("a merge-base that never ran is not git's own 'not an ancestor'", async () => {
  const f = fixture();
  const tip = git(f.repo, ["rev-parse", "main"]).trim();
  const tree = { path: f.trees.reap, branch: "wtgui/reapMe-a1b2c3", head: tip };

  const gone = await mergedProof({ repo: f.repo, tree, base: "main", run: plantedRunner({ subcommand: "merge-base" }) });
  assert.equal(gone.merged, false);
  assert.match(gone.why, /COULD NOT RUN/);
  assert.match(gone.why, /spawn ENOENT/);
  assert.doesNotMatch(gone.why, /exit \d/);
  assert.doesNotMatch(gone.why, /not an ancestor/, "a read that never ran answers neither way");

  const failed = await mergedProof({ repo: f.repo, tree, base: "main", run: plantedRunner({ subcommand: "merge-base", code: 3 }) });
  assert.equal(failed.merged, false);
  assert.match(failed.why, /RAN AND FAILED \(exit 3\)/);
});

test("the prune keeps every tree when a read never ran, and still reaps the same fixture with a working git", async () => {
  const f = fixture();
  const rows = readQueues(f.state);
  const jobs = [{ id: "job-live-1", status: "running", cwd: f.trees.live }];
  const base = { repo: f.repo, stateDir: f.state, projects: [{ name: f.project, path: f.repo }], rows, jobs, panel: null, book: [], ownPaths: [scratch("own")], now: NOW, log: () => {} };

  const planted = await pruneTrees({ ...base, run: plantedRunner({ subcommand: "merge-base" }), apply: true, allow: grantFor([f.trees.reap]), sleep: null });
  assert.equal(planted.due.length, 0, "a read that never ran makes nothing due");
  assert.equal(planted.removed.length, 0, "nothing is removed because of a failure");
  const why = new Map(planted.kept.map((k) => [slash(k.path), k.why])).get(slash(f.trees.reap));
  assert.ok(why, "the merged-by-ancestor tree is kept by name");
  assert.match(String(why), /COULD NOT RUN/);
  assert.match(String(why), /spawn ENOENT/);
  assert.doesNotMatch(String(why), /exit \d/);
  assert.doesNotMatch(String(why), /not an ancestor/);
  assert.equal(existsSync(f.trees.reap), true, "the tree is still standing");

  const real = await pruneTrees({ ...base, run, apply: false });
  assert.deepEqual(real.due.map((r) => slash(r.path)), [slash(f.trees.reap)], "with a working git the same fixture still reaps exactly that tree");
});

test("censusCounts counts the four populations the brief asks for", () => {
  const counts = censusCounts({
    treeResult: { counts: { seen: 10, unregistered: 2, reap: 3, keep: 7 } },
    entries: new Array(5).fill({}),
    ledgerPlan: { due: new Array(4).fill({}), kept: [{ kind: "live-tree" }, { kind: "branch" }] },
    projects: [{ name: "a" }, { name: "b" }],
  });
  assert.equal(counts.worktreesDirs, 2);
  assert.equal(counts.directories, 12);
  assert.equal(counts.entries, 5);
  assert.equal(counts.drop, 4);
  assert.equal(counts.entryLiveTree, 1);
  assert.equal(counts.entryBranch, 1);
});

test("the ledger apply skips an entry whose key vanished between plan and write", async () => {
  const file = path.join(scratch("ledger"), "tree-names.json");
  writeFileSync(file, `${JSON.stringify({ version: 1, trees: { "p::aaaaaa": { dir: "gone-aaaaaa" } } }, null, 2)}\n`, "utf8");
  const doc = JSON.parse(readFileSync(file, "utf8"));
  const out = applyLedgerPlan({ file, doc, plan: { due: [{ key: "p::bbbbbb" }] }, now: NOW });
  assert.equal(out.changed, false);
  assert.equal(out.dropped, 0);
});
