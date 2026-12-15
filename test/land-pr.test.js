// The landing that finishes its own changelog, pinned where it decides: the refusals before anything is merged,
// the shape of the PR it reads, and one real repository with a linked tree and an origin - the command run from a
// WORKTREE (the way a landing agent runs it) merges through a stand-in gh, fast-forwards the PRIMARY checkout,
// renders there through land.mjs, and ends on `changelog --check` naming the count.
//
// The defect this file is about: `gh pr merge --rebase --admin` bypasses the pre-push render, so a landing that
// stopped at the merge left CHANGELOG.md stale at 1.53.6, at 1.60.0 through 1.60.3, at 1.65.0 and at 1.65.3.
// The fix is one command that does both, and the refusals are the part that has to happen FIRST: a merge that
// cannot be followed by its render is worse than no merge, because nobody then owns the render.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { describe } from "node:test";
import { changelogLine, foldSentence, landPrPlan, mergeRead, parseArgs, primaryCheckout, readPullRequest, rebaseRefused, releaseCount, rewriteParents, salvageFoldPlan, verifyMergedTree } from "../tools/land-pr.mjs";
import { GIT_TEST_ENV, GIT_TEST_ID, ROOT, configureRepo, git } from "../tools/panel-testkit.mjs";

const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);
const DASH = String.fromCharCode(8212); // the separator the check prints, kept out of the source on purpose
const VIEW_JSON = "number,url,state,mergeCommit,baseRefName,headRefName,headRefOid,mergeable,mergeStateStatus";

// The bounds this file runs under. Measured 2026-12-15 on this 16-core host: one `git` spawn in a throwaway
// repository is 100-300 ms and one landing against the stand-in host is ~30 of them, so the file's wall time is
// the fixtures plus the landings - and it used to run all of it in one blocked event loop, which is why plain
// `node test/land-pr.test.js` printed nothing for 560 s and read as a hang. None of these bounds is a skip: a
// child that overruns one KILLS the test by name.
const BUILD_TIMEOUT_MS = 30_000; // one git command while a fixture is built
const RUN_TIMEOUT_MS = 120_000; // one landing against the stand-in gh
const TEST_TIMEOUT_MS = 180_000; // one test, so a wedged child fails it instead of holding the file open
const LANES = Number(process.env.LAND_PR_TEST_LANES || 10); // heavy tests in flight at once - measured best on this host

// ---------- the pure half ----------

test("parseArgs takes a number, a URL or nothing, and refuses the rest", () => {
  assert.deepEqual(parseArgs([]).pr, null);
  assert.equal(parseArgs(["412"]).pr, "412");
  assert.equal(parseArgs(["https://github.com/JLRoper/agent-worktree-gui/pull/412"]).pr, "https://github.com/JLRoper/agent-worktree-gui/pull/412");
  const opt = parseArgs(["412", "--base", "trunk", "--check", "--gh-script", "fake.mjs"]);
  assert.equal(opt.base, "trunk");
  assert.equal(opt.check, true);
  assert.equal(opt.gh, "fake.mjs");
  assert.equal(opt.method, "rebase", "the default route is a rebase");
  // The landing prompt's own command: `npm run land:pr -- <n> --squash --admin` must parse as the reader wrote it.
  const squash = parseArgs(["412", "--squash", "--admin"]);
  assert.equal(squash.method, "squash");
  assert.equal(squash.admin, true);
  assert.throws(() => parseArgs(["--nope"]), /unknown argument/);
});

test("readPullRequest reduces gh's view to the facts the landing judges, GitHub's mergeable answer included", () => {
  const open = readPullRequest(
    '{"number":7,"state":"OPEN","mergeCommit":null,"baseRefName":"main","headRefName":"feature","headRefOid":"abc1234def","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN"}',
  );
  assert.deepEqual(
    { number: open.number, state: open.state, merged: open.merged, mergeCommit: open.mergeCommit, base: open.base },
    { number: 7, state: "OPEN", merged: false, mergeCommit: null, base: "main" },
  );
  assert.equal(open.headCommit, "abc1234def");
  assert.deepEqual(mergeRead(open), { mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" });

  const merged = readPullRequest({ number: 7, state: "MERGED", mergeCommit: { oid: "abc1234def" }, baseRefName: "main" });
  assert.equal(merged.merged, true);
  assert.equal(merged.mergeCommit, "abc1234def");

  // A view that carries neither field is not "fine": it reads UNKNOWN, the same as GitHub mid-computation.
  const bare = readPullRequest({ number: 7, state: "OPEN", baseRefName: "main" });
  assert.deepEqual(mergeRead(bare), { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" });
});

test("releaseCount reads the count out of the line the check prints, and invents none", () => {
  assert.equal(releaseCount(`changelog: CHANGELOG.md is current ${DASH} 445 releases`), 445);
  assert.equal(releaseCount("changelog: CHANGELOG.md is out of date"), null);
  assert.equal(releaseCount(""), null);
});

test("changelogLine reads the file's own line out of the check's output, with no long dash left in it", () => {
  assert.equal(
    changelogLine(`land: rendered CHANGELOG.md ${DASH} 445 releases\nchangelog: CHANGELOG.md is current ${DASH} 445 releases\n`),
    "CHANGELOG.md is current - 445 releases",
  );
  assert.equal(
    changelogLine(`land: CHANGELOG.md is stale ${DASH} it would add v1.2.3\nland: run npm run land on main after the merge`),
    "CHANGELOG.md is stale - it would add v1.2.3",
  );
  // A refusal that never named the file still has a sentence worth repeating.
  assert.equal(changelogLine(`land: refused ${DASH} this render names 1 commit main does not carry`), "refused - this render names 1 commit main does not carry");
  assert.equal(changelogLine(""), "");
});

const ok = {
  pr: { number: 7, state: "OPEN", base: "main", merged: false, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" },
  base: "main",
  primaryBranch: "main",
  tracked: 0,
  ahead: 0,
  behind: 2,
};

test("landPrPlan merges only a checkout it could then render, and every refusal names the reason", () => {
  assert.equal(landPrPlan(ok).action, "merge");
  assert.match(landPrPlan(ok).why, /--rebase --admin/);
  // A squash route is named as itself, and its conflict fix is a merge of the base into the branch, not a rebase:
  // the two leave different history, so one route's instructions must not be printed for the other.
  assert.match(landPrPlan({ ...ok, method: "squash" }).why, /would be merged with --squash --admin/);
  assert.match(
    landPrPlan({ ...ok, method: "squash", pr: { ...ok.pr, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" } }).why,
    /merge main into the branch, push it and run this again/,
  );
  // The verdict carries GitHub's own two fields, so a reader of --check sees what was read, not only the answer.
  assert.match(landPrPlan(ok).why, /mergeable MERGEABLE, mergeStateStatus CLEAN/);

  const closed = landPrPlan({ ...ok, pr: { number: 7, state: "CLOSED", base: "main", merged: false } });
  assert.equal(closed.action, "refuse");
  assert.match(closed.why, /CLOSED, not MERGED/);

  const otherBase = landPrPlan({ ...ok, pr: { number: 7, state: "OPEN", base: "release", merged: false } });
  assert.match(otherBase.why, /targets release, not main/);

  const onBranch = landPrPlan({ ...ok, primaryBranch: "wtgui/somewhere" });
  assert.match(onBranch.why, /primary checkout is on wtgui\/somewhere, not main/);

  const tracked = landPrPlan({ ...ok, tracked: 2, dirtyLines: [" M package.json", "M lib/x.js"] });
  assert.match(tracked.why, /2 tracked changes \( M package\.json; M lib\/x\.js\)/);

  const ahead = landPrPlan({ ...ok, ahead: 1 });
  assert.match(ahead.why, /1 commit main does not have/);

  assert.equal(landPrPlan({ pr: null }).action, "refuse");
});

test("GitHub's own mergeable answer decides the plan: MERGEABLE proceeds, CONFLICTING and DIRTY refuse by name, UNKNOWN refuses as unknown", () => {
  const at = (mergeable, mergeStateStatus) => ({ ...ok, pr: { ...ok.pr, mergeable, mergeStateStatus } });

  // 1. MERGEABLE: the only state that proceeds, and the base moving (BEHIND) or branch protection (BLOCKED) is not
  //    a refusal - a merge handles the first and --admin is for the second.
  assert.equal(landPrPlan(at("MERGEABLE", "CLEAN")).action, "merge");
  assert.equal(landPrPlan(at("MERGEABLE", "BEHIND")).action, "merge");
  assert.equal(landPrPlan(at("MERGEABLE", "BLOCKED")).action, "merge");

  // 2. CONFLICTING: refused by the field it was read from, before any merge is attempted.
  const conflicting = landPrPlan(at("CONFLICTING", "DIRTY"));
  assert.equal(conflicting.action, "refuse");
  assert.match(conflicting.why, /PR #7 is CONFLICTING against main \(mergeable CONFLICTING\)/);

  // 3. DIRTY: GitHub reads the branch as carrying conflicts even when `mergeable` itself says MERGEABLE.
  const dirty = landPrPlan(at("MERGEABLE", "DIRTY"));
  assert.equal(dirty.action, "refuse");
  assert.match(dirty.why, /PR #7 is DIRTY against main \(mergeStateStatus DIRTY\)/);

  // 4. UNKNOWN: after a push GitHub has not computed mergeability yet. It is neither a no nor a yes, so the plan
  //    says so instead of borrowing either answer.
  const unknown = landPrPlan(at("UNKNOWN", "UNKNOWN"));
  assert.equal(unknown.action, "refuse");
  assert.match(unknown.why, /has not finished computing/);
  assert.match(unknown.why, /mergeable UNKNOWN, mergeStateStatus UNKNOWN/);
  assert.doesNotMatch(unknown.why, /would be merged/);
  assert.doesNotMatch(unknown.why, /CONFLICTING|DIRTY/);

  // A merged PR is exempt: GitHub stops computing it, so skip-merge must not be turned into an UNKNOWN refusal.
  const merged = landPrPlan({ ...ok, pr: { ...ok.pr, state: "MERGED", merged: true, mergeCommit: "abc1234def", mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" } });
  assert.equal(merged.action, "skip-merge");
});

test("an already-merged PR skips the merge and leaves only the fast-forward and the render", () => {
  const merged = landPrPlan({ ...ok, pr: { number: 7, state: "MERGED", base: "main", merged: true, mergeCommit: "abc1234def" } });
  assert.equal(merged.action, "skip-merge");
  assert.match(merged.why, /already MERGED at abc1234/);
});

test("the tree proof accepts byte identity with the branch tip, accepts the base-plus-tip merge when the base moved, and refuses anything else", () => {
  const v = { tipCommit: "aaaaaaa1111", mergedCommit: "bbbbbbb2222", base: "origin/main" };

  // Byte identity: the strongest claim, and the one a squash makes when the base has not moved.
  const identical = verifyMergedTree({ ...v, mergedTree: "t1tree", tipTree: "t1tree", expectedTree: "t1tree" });
  assert.equal(identical.ok, true);
  assert.equal(identical.identical, true);
  assert.match(identical.why, /is byte-identical to the branch tip aaaaaaa/);

  // The base moved after the branch was cut: the merged tree is the merge of the base and the tip, not the tip.
  const moved = verifyMergedTree({ ...v, mergedTree: "t2tree", tipTree: "t1tree", expectedTree: "t2tree" });
  assert.equal(moved.ok, true);
  assert.equal(moved.identical, false);
  assert.match(moved.why, /is the merge of origin\/main and the branch tip aaaaaaa/);

  // A squash that dropped the branch's change is neither, and must not be reported as a landing.
  const dropped = verifyMergedTree({ ...v, mergedTree: "t3tree", tipTree: "t1tree", expectedTree: "t2tree" });
  assert.equal(dropped.ok, false);
  assert.match(dropped.why, /is neither the branch tip aaaaaaa nor the merge of origin\/main and it \(t2tree\)/);
  assert.match(dropped.why, /cannot be reported as finished/);

  // No readable tree on the merged commit is a failure, not a pass.
  assert.equal(verifyMergedTree({ ...v, mergedTree: null, tipTree: "t1tree" }).ok, false);
});

test("only the refusal a branch carrying merge commits earns licenses the squash fallback", () => {
  assert.equal(rebaseRefused("GraphQL: This branch can't be rebased because it has merge commits (mergePullRequest)"), true);
  assert.equal(rebaseRefused("GraphQL: Rebase merging is not allowed for this repository (mergePullRequest)"), true);
  assert.equal(rebaseRefused("GraphQL: Pull request has merge conflicts (mergePullRequest)"), false);
  assert.equal(rebaseRefused("HTTP 502: Bad gateway"), false);
  assert.equal(rebaseRefused(""), false);
});

// The fold, as a decision over the branch's own commits. The successor's tree already carries the salvaged files,
// so dropping the machine commit changes no tree and leaves the successor's own message as the record of the work.
test("a salvage commit is planned onto the commit that follows it, and one with nothing after it is left for the squash route", () => {
  const WIP = "wip: row 1112 salvaged from run run_32f9464ac3fb43d99960321de4d3a848";
  const commits = [
    { sha: "a".repeat(7), parents: ["base"], subject: "feat: the first capability" },
    { sha: "b".repeat(7), parents: ["a".repeat(7)], subject: WIP },
    { sha: "c".repeat(7), parents: ["b".repeat(7)], subject: "feat: the capability after the salvage" },
    { sha: "d".repeat(7), parents: ["c".repeat(7)], subject: "chore: 1.1.0 - the version this landing carries" },
  ];
  const plan = salvageFoldPlan(commits);
  assert.equal(plan.folds.length, 1, "one fold, into one successor");
  assert.deepEqual(plan.folds[0].commits.map((c) => c.sha), ["b".repeat(7)]);
  assert.equal(plan.folds[0].into.sha, "c".repeat(7));
  assert.deepEqual(plan.alone, []);
  assert.match(foldSentence(plan.folds), /bbbbbbb "wip: row 1112 salvaged from run run_32f9464ac3fb43d99960321de4d3a848" into ccccccc "feat: the capability after the salvage"/);

  // Two consecutive salvage commits are one fold, not two, and the ordinary commits around them are not touched.
  const pair = salvageFoldPlan([
    { sha: "1".repeat(7), parents: ["base"], subject: "chore: tidy" },
    { sha: "2".repeat(7), parents: ["1".repeat(7)], subject: WIP },
    { sha: "3".repeat(7), parents: ["2".repeat(7)], subject: "salvaged from run run_second" },
    { sha: "4".repeat(7), parents: ["3".repeat(7)], subject: "fix: the work the runs left" },
  ]);
  assert.equal(pair.folds.length, 1);
  assert.deepEqual(pair.folds[0].commits.map((c) => c.sha), ["2".repeat(7), "3".repeat(7)]);
  assert.equal(pair.folds[0].into.sha, "4".repeat(7));

  // A salvage commit with nothing after it cannot be folded by dropping, and a salvage MERGE would lose a parent.
  const lone = salvageFoldPlan([{ sha: "5".repeat(7), parents: ["base"], subject: WIP }]);
  assert.deepEqual(lone.folds, []);
  assert.equal(lone.alone.length, 1);
  const merge = salvageFoldPlan([{ sha: "6".repeat(7), parents: ["a".repeat(7), "b".repeat(7)], subject: WIP }, { sha: "7".repeat(7), parents: ["6".repeat(7)], subject: "feat: x" }]);
  assert.equal(merge.folds.length, 0, "a salvage merge is never folded: dropping it would lose a parent");
  assert.equal(merge.merges.length, 1, "and the landing reads it to choose the squash route");

  // A branch with no salvage commit plans nothing at all: the landing's behaviour is unchanged.
  assert.deepEqual(salvageFoldPlan([{ sha: "8".repeat(7), parents: ["base"], subject: "feat: ordinary" }]), { folds: [], alone: [], merges: [] });
});

test("a rewritten commit object keeps every byte but its parent lines", () => {
  const raw = [
    "tree 1111111111111111111111111111111111111111",
    "parent aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "parent bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "author A U Thor <author@example.invalid> 1700000000 +0000",
    "committer C O Mitter <committer@example.invalid> 1700000001 +0000",
    "",
    "feat: the capability after the salvage",
    "",
    "The body, with a blank line and a trailing note.",
    "",
  ].join("\n");
  const out = rewriteParents(raw, ["c".repeat(40)]);
  assert.equal(out, raw.replace(`parent ${"a".repeat(40)}\nparent ${"b".repeat(40)}`, `parent ${"c".repeat(40)}`));
  assert.equal(out.split("\n").filter((l) => l.startsWith("parent ")).length, 1);
  assert.match(out, /^tree 1+$/m);
  assert.match(out, /^The body, with a blank line and a trailing note\.$/m);
});

// The heavy half runs in lanes: each test owns a copy of the fixture and drives real child processes, so the file's
// wall time is about (tests / LANES) x one test instead of the sum of seventeen. The block is left unindented on
// purpose - re-indenting six hundred unchanged lines would bury every line this row actually changes.
describe("the real half: a linked tree, an origin and a stand-in gh", { concurrency: LANES }, () => {
test("primaryCheckout names the primary checkout, not the linked tree asking", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    assert.equal(primaryCheckout(box.linked).replace(/\\/g, "/"), box.work.replace(/\\/g, "/"));
    assert.equal(primaryCheckout(box.work).replace(/\\/g, "/"), box.work.replace(/\\/g, "/"));
  } finally {
    box.done();
  }
});

// ---------- the real half: a linked tree, an origin, and a stand-in gh ----------

function copyTools(dest) {
  mkdirSync(path.join(dest, "tools"), { recursive: true });
  for (const f of ["land.mjs", "land-pr.mjs", "changelog.mjs", "changelog-scope.mjs", "changelog-scope.json", "release-history.mjs", "release-tag.mjs", "verify-version-tags.mjs", "version-number.mjs"]) {
    writeFileSync(
      path.join(dest, "tools", f),
      readFileSync(path.join(ROOT, "tools", f), "utf8").split(CR + LF).join(LF),
      "utf8",
    );
  }
}

// The stand-in host. `gh pr view` reads a file; `gh pr merge` does what GitHub does to the remote. A rebase merge
// re-CREATES the branch's commit (the same tree on a new sha); a squash merge makes ONE commit on the base whose
// tree is the branch's, which is what the tool proves after a fallback. A `refuseRebase` state answers the rebase
// request with the message GitHub sends for a branch carrying merge commits - the refusal PR #956 hit - so the
// fallback can be driven end to end. Every call is appended to a log, so the test can assert the ARGUMENTS the
// command sends (the --rebase --admin and the --squash --admin in particular) and that a refusal sends none.
const FAKE_GH = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const argv = process.argv.slice(2);
const state = JSON.parse(readFileSync(process.env.LAND_PR_FAKE, "utf8"));
appendFileSync(state.log, argv.join(" ") + "\\n");
const gitOut = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
if (argv[0] === "pr" && argv[1] === "view") {
  console.log(JSON.stringify(state.view));
  process.exit(0);
}
if (argv[0] === "pr" && argv[1] === "merge") {
  const { bare, branch, linked } = state.merge;
  const method = argv.includes("--squash") ? "squash" : "rebase";
  if (method === "rebase" && state.refuseRebase) {
    console.error("GraphQL: This branch can't be rebased because it has merge commits (mergePullRequest)");
    process.exit(1);
  }
  let tip;
  if (method === "squash") {
    const base = gitOut("-C", linked, "rev-parse", "origin/main");
    const tree = state.squashDrops
      ? gitOut("-C", linked, "rev-parse", base + "^{tree}")
      : gitOut("-C", linked, "rev-parse", branch + "^{tree}");
    tip = gitOut("-C", linked, "commit-tree", tree, "-p", base, "-m", "squash: " + branch);
    execFileSync("git", ["-C", linked, "push", "-q", bare, tip + ":refs/heads/main"], { stdio: "ignore" });
  } else {
    execFileSync("git", ["-C", linked, "commit", "-q", "--amend", "--no-edit"], {
      stdio: "ignore",
      env: { ...process.env, GIT_COMMITTER_DATE: "2027-01-01T00:00:00 +0000" },
    });
    tip = gitOut("-C", linked, "rev-parse", "HEAD");
    execFileSync("git", ["-C", linked, "push", "-q", bare, branch + ":refs/heads/main"], { stdio: "ignore" });
  }
  const next = { ...state, view: { ...state.view, state: "MERGED", mergeCommit: { oid: tip } } };
  writeFileSync(process.env.LAND_PR_FAKE, JSON.stringify(next, null, 2));
  console.log("merged " + tip);
  process.exit(0);
}
console.error("fake gh: unsupported " + argv.join(" "));
process.exit(2);
`;

// ---------- the fixture: built once, copied per test ----------
//
// One repository with a linked tree, an origin and a stand-in gh costs sixteen `git` spawns, and on this host one
// spawn costs 100-300 ms, so building it inside every test was 17 x ~9 s of the file's wall time. It is built
// ONCE - the template - and each test takes a copy: a directory copy of a small repository is ~150 ms, and the
// three files that carry an absolute path are rewritten to the copy (the work's origin, the worktree's gitdir, and
// the linked tree's .git file). Nothing else is path-dependent: the objects, refs and worktree are the same bytes,
// so a copy's tips are the template's tips and the stand-in host's headRefOid still names the branch.
//
// The two variants that change the branch's HISTORY rather than the state file - the salvage commit in the middle of
// the branch, and a concurrent landing that took the number - are still built from scratch by buildSandbox(): both
// are one test's fixture, and deriving them from the template would be a second fixture wearing a path rewrite.
//
// EVERY CHILD IS BOUNDED. This is a gate, and a gate that hangs reports nothing: the landings are spawned
// asynchronously with their own timeout, so the event loop turns (the reporter can print), node's per-test timeout
// can fire, and a wedged child fails the test by name instead of holding the file open forever.

const FIXTURE_PATHS = ["work/.git/config", "work/.git/worktrees/linked/gitdir", "linked/.git"];
const slashPath = (p) => String(p || "").split(String.fromCharCode(92)).join("/");

// One bounded async git for the fixture build. Awaiting it (rather than execFileSync) is what lets the other lanes'
// landings run while this one waits, and the timeout is what stops a locked repository from hanging the file.
function gitAsync(cwd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["-C", cwd, ...GIT_TEST_ID, ...args], {
      env: GIT_TEST_ENV,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, BUILD_TIMEOUT_MS);
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`git ${args.join(" ")} in ${cwd} did not finish in ${BUILD_TIMEOUT_MS}ms and was killed`));
        return;
      }
      if (status !== 0) {
        reject(new Error(`git ${args.join(" ")} in ${cwd} failed (${status}): ${err.trim()}`));
        return;
      }
      resolve(out.split(CR).join("").trim());
    });
  });
}

// One landing, run the way a landing agent runs it: a child process in the linked tree, its stdout and stderr
// drained by listeners (a pipe nobody reads is the classic silent deadlock), and a timeout that kills it and
// fails the test with the command and whatever it had said.
function runLanding(linked, stateFile, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(linked, "tools", "land-pr.mjs"), ...args], {
      cwd: linked,
      env: { ...process.env, LAND_PR_FAKE: stateFile, GIT_TERMINAL_PROMPT: "0" },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, RUN_TIMEOUT_MS);
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`land-pr ${args.join(" ")} did not finish in ${RUN_TIMEOUT_MS}ms and was killed - it had printed: ${`${out}${err}`.trim().slice(0, 400)}`));
        return;
      }
      resolve({ status, stdout: out, stderr: err });
    });
  });
}

// The handle a test works with. Same shape as before this row: dir, work, linked, stateFile, log, calls, run, done.
function boxAt(dir) {
  const work = path.join(dir, "work");
  const linked = path.join(dir, "linked");
  const stateFile = path.join(dir, "gh.json");
  const log = path.join(dir, "gh.log");
  return {
    dir,
    work,
    linked,
    stateFile,
    log,
    calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean),
    run: (...args) => runLanding(linked, stateFile, args),
    // A killed child can still hold a handle in the tree for a moment; a temp directory that will not delete is
    // not a test failure, but a test that fails on it would hide the one that matters.
    done: () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          rmSync(dir, { recursive: true, force: true });
          return;
        } catch (e) {
          if (attempt === 4) return;
        }
      }
    },
  };
}

// The one repository every base test is a copy of. `extra` here is only the build-time kind: salvage (a machine
// commit in the middle of the branch) and otherLanding (a concurrent landing that took the number).
async function buildSandbox(view = { state: "OPEN", mergeCommit: null }, extra = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-land-pr-"));
  const bare = path.join(dir, "origin.git");
  const work = path.join(dir, "work");
  const linked = path.join(dir, "linked");
  mkdirSync(work, { recursive: true });
  await gitAsync(dir, ["init", "-q", "--bare", "-b", "main", bare]);
  await gitAsync(dir, ["init", "-q", "-b", "main", work]);
  configureRepo(work);
  await gitAsync(work, ["config", "core.autocrlf", "false"]);
  await gitAsync(work, ["remote", "add", "origin", bare.replace(/\\/g, "/")]);
  // A GitHub remote for the render's links: the base's file carries them and changelog.mjs refuses without one.
  await gitAsync(work, ["remote", "add", "github", "git@github.com:JTest/sandbox.git"]);
  copyTools(work);
  writeFileSync(path.join(work, "package.json"), `{\n  "name": "sandbox",\n  "version": "1.0.0",\n  "private": true\n}\n`, "utf8");
  writeFileSync(path.join(work, "CHANGELOG.md"), "# Changelog\n", "utf8");
  await gitAsync(work, ["add", "-A"]);
  await gitAsync(work, ["commit", "-q", "-m", "feat: the first capability, so a release has something to name"]);
  await gitAsync(work, ["push", "-q", "-u", "origin", "main"]);
  await gitAsync(work, ["checkout", "-q", "-b", "feature"]);
  if (extra.salvage) {
    // The panel's salvage of a reaped run, committed on the branch before the worker's own commit: the machine
    // subject a rebase merge would replay onto the base as its own commit.
    writeFileSync(path.join(work, "salvaged-run.txt"), "the reaped run's uncommitted files\n", "utf8");
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "wip: row 1112 salvaged from run run_32f9464ac3fb43d99960321de4d3a848"]);
  }
  const pkg = path.join(work, "package.json");
  writeFileSync(pkg, readFileSync(pkg, "utf8").replace(/"version":\s*"[^"]*"/, '"version": "1.1.0"'), "utf8");
  await gitAsync(work, ["commit", "-q", "-am", "feat: the capability this landing carries, and its version"]);
  // The claim `version.mjs apply` makes: an annotated v<version> on the branch's bump commit, pushed so every lane
  // reads the number as taken. A rebase merge re-creates that commit, and this is the tag it orphans.
  await gitAsync(work, ["tag", "-a", "v1.1.0", "-m", "v1.1.0"]);
  await gitAsync(work, ["push", "-q", "origin", "feature"]);
  await gitAsync(work, ["push", "-q", "origin", "refs/tags/v1.1.0"]);
  // The primary goes back to the base before the linked tree takes the branch: the landing runs FROM a worktree
  // and renders IN the primary checkout, which is the whole shape of the command.
  await gitAsync(work, ["checkout", "-q", "main"]);
  if (extra.otherLanding) {
    // A concurrent landing that took the same number: main declares 1.1.0 from a commit the branch does not carry,
    // and its claim is the one the remote's v1.1.0 names. This is the row-870 race, built from the remote's side.
    const otherPkg = path.join(work, "package.json");
    writeFileSync(otherPkg, readFileSync(otherPkg, "utf8").replace(/"version":\s*"[^"]*"/, '"version": "1.1.0"'), "utf8");
    writeFileSync(path.join(work, "other-lane.txt"), "the other lane's change\n", "utf8");
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "chore: 1.1.0 - the version this landing carries"]);
    await gitAsync(work, ["push", "-q", "origin", "main"]);
    await gitAsync(work, ["tag", "-f", "-a", "v1.1.0", "-m", "v1.1.0"]);
    await gitAsync(work, ["push", "-q", "--force", "origin", "refs/tags/v1.1.0"]);
  }
  await gitAsync(work, ["worktree", "add", "-q", linked, "feature"]);

  const stateFile = path.join(dir, "gh.json");
  const log = path.join(dir, "gh.log");
  writeFileSync(log, "", "utf8");
  writeFileSync(
    stateFile,
    JSON.stringify(
      {
        view: {
          number: 7,
          url: "https://github.com/JTest/sandbox/pull/7",
          baseRefName: "main",
          headRefName: "feature",
          headRefOid: await gitAsync(work, ["rev-parse", "feature"]),
          mergeable: "MERGEABLE",
          mergeStateStatus: "CLEAN",
          ...view,
        },
        merge: { work, bare, linked, branch: "feature" },
        ...extra,
        log,
      },
      null,
      2,
    ),
    "utf8",
  );
  writeFileSync(path.join(dir, "fake-gh.mjs"), FAKE_GH.trimStart(), "utf8");
  return boxAt(dir);
}

// The template is built by the first test that needs one, and its promise is shared so that tests starting in
// parallel lanes all wait on the same build instead of racing to make four repositories.
let templatePromise = null;
function template() {
  if (!templatePromise) {
    templatePromise = buildSandbox().then((box) => {
      process.on("exit", () => {
        try {
          rmSync(box.dir, { recursive: true, force: true });
        } catch {
          /* a template left in the temp directory is not worth a failed run */
        }
      });
      return box.dir;
    });
  }
  return templatePromise;
}

// A test's own repository: a copy of the template with the three absolute paths pointed at the copy, and a
// stand-in host that answers for THIS copy (its own state file and its own call log).
async function sandbox(view = { state: "OPEN", mergeCommit: null }, extra = {}) {
  const tpl = await template();
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-land-pr-"));
  cpSync(tpl, dir, { recursive: true });
  for (const rel of FIXTURE_PATHS) {
    const file = path.join(dir, rel);
    const text = readFileSync(file, "utf8");
    const at = slashPath(tpl);
    if (!text.includes(at)) throw new Error(`the fixture copy did not carry ${rel} at the template path, so its remotes cannot be pointed at the copy`);
    // The copied file keeps the template's read-only bit from git; on Windows a rename over it is what works.
    rmSync(file, { force: true });
    writeFileSync(file, text.split(at).join(slashPath(dir)), "utf8");
  }
  const stateFile = path.join(dir, "gh.json");
  const log = path.join(dir, "gh.log");
  writeFileSync(log, "", "utf8");
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  writeFileSync(
    stateFile,
    JSON.stringify(
      {
        ...state,
        ...extra,
        view: { ...state.view, ...view },
        merge: { work: path.join(dir, "work"), bare: path.join(dir, "origin.git"), linked: path.join(dir, "linked"), branch: "feature" },
        log,
      },
      null,
      2,
    ),
    "utf8",
  );
  return boxAt(dir);
}

test("one run from the worktree merges, fast-forwards the primary checkout, renders there and prints the count", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const before = git(box.work, ["rev-parse", "main"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // The merge was asked for with the admin bypass, which is what this repo's ruleset requires and what bypasses
    // the pre-push render - the reason the render has to ride in the same command.
    assert.ok(box.calls().includes("pr merge 7 --rebase --admin"), box.calls().join("\n"));
    assert.match(text, /land-pr: PR #7 is MERGED - merge commit [0-9a-f]{7}/);
    assert.match(text, /land-pr: the merged tree [0-9a-f]{7} is byte-identical to the branch tip [0-9a-f]{7}/);
    assert.match(text, /fast-forwarded [0-9a-f]{7} -> [0-9a-f]{7}/);
    assert.match(text, /changelog --check reads current - 2 releases/);

    // The primary checkout moved, and its tip is the landing plus its render - one CHANGELOG.md commit, pushed.
    const head = git(box.work, ["rev-parse", "HEAD"]);
    assert.notEqual(head, before);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), head, "the render is pushed");
    assert.deepEqual(git(box.work, ["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean), ["CHANGELOG.md"]);
    assert.equal(git(box.work, ["status", "--porcelain", "-uno"]), "");

    // The file the check just called current names the release the landing carried.
    const changelog = readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8");
    assert.match(changelog, /## v1\.1\.0 /);
    assert.match(changelog, /2 releases from v1\.0\.0/);

    // A second run is idempotent: the PR reads MERGED, the checkout is at the tip, and nothing is committed twice.
    const again = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const againText = `${again.stdout || ""}${again.stderr || ""}`;
    assert.equal(again.status, 0, againText);
    assert.match(againText, /already MERGED|is MERGED/);
    assert.match(againText, /changelog --check reads current - 2 releases/);
    assert.equal(git(box.work, ["rev-parse", "HEAD"]), head, "the second run commits nothing");
    assert.equal(box.calls().filter((l) => l.startsWith("pr merge")).length, 1, "the second run merges nothing");
  } finally {
    box.done();
  }
});

test("a refused landing merges nothing, and says why before it touches the tip", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox({ state: "CLOSED" });
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    assert.match(text, /land-pr: refused - PR #7 is CLOSED, not MERGED/);
    assert.deepEqual(box.calls(), [`pr view 7 --json ${VIEW_JSON}`]);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), before);
  } finally {
    box.done();
  }
});

test("--check judges only: it reads GitHub's mergeable answer, merges nothing and writes nothing", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const r = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.match(text, /PR #7 reads OPEN, mergeable MERGEABLE, mergeStateStatus CLEAN/);
    assert.match(text, /would proceed - PR #7 would be merged with --rebase --admin \(mergeable MERGEABLE, mergeStateStatus CLEAN\)/);
    assert.equal(box.calls().filter((l) => l.startsWith("pr merge")).length, 0);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), before);
    assert.equal(readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8"), "# Changelog\n");
  } finally {
    box.done();
  }
});

test("--check refuses a CONFLICTING PR by the field it read, before any merge is attempted", { timeout: TEST_TIMEOUT_MS }, async () => {
  for (const [mergeable, mergeStateStatus, want] of [
    ["CONFLICTING", "DIRTY", /refused - PR #7 is CONFLICTING against main \(mergeable CONFLICTING\)/],
    ["MERGEABLE", "DIRTY", /refused - PR #7 is DIRTY against main \(mergeStateStatus DIRTY\)/],
    ["UNKNOWN", "UNKNOWN", /refused - GitHub has not finished computing/],
  ]) {
    const box = await sandbox({ state: "OPEN", mergeCommit: null, mergeable, mergeStateStatus });
    try {
      const r = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
      const text = `${r.stdout || ""}${r.stderr || ""}`;
      assert.equal(r.status, 1, text);
      assert.match(text, new RegExp(`PR #7 reads OPEN, mergeable ${mergeable}, mergeStateStatus ${mergeStateStatus}`));
      assert.match(text, want);
      assert.deepEqual(box.calls(), [`pr view 7 --json ${VIEW_JSON}`], "a refusal sends no merge");
    } finally {
      box.done();
    }
  }
});

test("a post-push step that throws reports one sentence naming it, and leaves the tree and main where the merge left them", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    // The render step throws where nothing in tools/land.mjs catches it: a stand-in that fails on its first line,
    // committed on main so it is the tree's own state rather than an edit the landing would refuse. This is the
    // shape a transient fault takes inside a step the landing depends on, and the one the command must never answer
    // with a stack trace once the merge has happened.
    writeFileSync(path.join(box.work, "tools", "land.mjs"), 'throw new Error("the stand-in render cannot read the tag ledger");\n', "utf8");
    git(box.work, ["commit", "-q", "-am", "test: the render step stands in with a throwing script"]);
    git(box.work, ["push", "-q", "origin", "main"]);
    // The branch is behind that commit now, and the stand-in host pushes the branch to main: rebase it onto the
    // stand-in so the merge stays the fast-forward a rebase merge is.
    git(box.linked, ["rebase", "-q", "main"]);
    git(box.linked, ["push", "-q", "--force", "origin", "feature"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);

    // ONE sentence, naming the step, the merge commit and what the step said.
    const named = text.split("\n").filter((l) => l.includes("land-pr: the changelog render failed after the merge landed"));
    assert.equal(named.length, 1, text);
    assert.match(
      named[0],
      /^land-pr: the changelog render failed after the merge landed at [0-9a-f]{7} - the stand-in render cannot read the tag ledger; the merge cannot be undone, so fix the cause and run npm run land:pr again$/,
    );
    // No stack, and no echo of the source line that threw: the frames are what made a good landing unreadable.
    assert.doesNotMatch(text, /^\s+at /m, text);
    assert.doesNotMatch(text, /throw new Error\(/, text);

    // Nothing after the merge moved: main is the merge commit, the checkout is clean on it, and no render commit
    // was made on top of it. "The tree and main as they are" is the assertion, not a hope.
    const head = git(box.work, ["rev-parse", "HEAD"]);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), head);
    assert.equal(git(box.work, ["log", "-1", "--format=%s"]), "feat: the capability this landing carries, and its version");
    assert.equal(git(box.work, ["status", "--porcelain", "-uno"]), "");
  } finally {
    box.done();
  }
});

test("--check reads a freshly landed tree as done: the render the landing just pushed is current, not owed", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const landed = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    assert.equal(landed.status, 0, `${landed.stdout}${landed.stderr}`);
    const head = git(box.work, ["rev-parse", "HEAD"]);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), head, "the landing pushed its render");

    const r = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    // The state every landing leaves: merged, fast-forwarded, rendered. It must read finished, with no render
    // demanded and no number told to move - the two lines that made a good landing look unfinished.
    assert.match(text, /the changelog is current - 2 releases/);
    assert.match(text, /done - PR #7 is MERGED at [0-9a-f]{7}, the checkout carries it and the changelog is current; nothing is left to land/);
    assert.doesNotMatch(text, /the render is owed|must move|not current|would proceed/, text);

    // The judge wrote nothing and merged nothing: the tip, the file and the call log are the landing's.
    assert.equal(git(box.work, ["rev-parse", "HEAD"]), head);
    assert.equal(git(box.work, ["status", "--porcelain", "-uno"]), "");
    assert.equal(box.calls().filter((l) => l.startsWith("pr merge")).length, 1, "the judge merges nothing");
  } finally {
    box.done();
  }
});

test("--check fails a landed PR whose render is really missing, and names the render as owed", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const landed = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    assert.equal(landed.status, 0, `${landed.stdout}${landed.stderr}`);
    // The damage a landing that died before its render leaves: the merge is on main, the render commit is not.
    // Dropping it from the checkout AND from the remote is what makes this a missing render rather than a
    // fast-forward that is merely behind.
    git(box.work, ["reset", "-q", "--hard", "HEAD~1"]);
    git(box.work, ["push", "-q", "--force", "origin", "main"]);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), git(box.work, ["rev-parse", "HEAD"]));

    const r = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    assert.match(text, /the changelog is not current - CHANGELOG\.md is stale/);
    assert.match(text, /not done - PR #7 is MERGED at [0-9a-f]{7}, but the render is owed; run npm run land:pr to finish it/);
    assert.doesNotMatch(text, /nothing is left to land/, text);
  } finally {
    box.done();
  }
});

test("the primary checkout's own untracked artifacts do not stop the render, and the commit is still one file", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    writeFileSync(path.join(box.work, "config.7330.json"), "{}\n", "utf8");
    appendFileSync(path.join(box.work, "local-note.md"), "another run's artifact\n", "utf8");
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.match(text, /2 untracked files left alone/);
    assert.match(text, /changelog --check reads current - 2 releases/);
    assert.deepEqual(git(box.work, ["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean), ["CHANGELOG.md"]);
    assert.equal(readFileSync(path.join(box.work, "config.7330.json"), "utf8"), "{}\n", "the stray file is not touched");
  } finally {
    box.done();
  }
});

// The commit origin's v<version> tag peels to - the `^{}` line, which is the one a reader (and the gate) follows.
function peeled(box, name = "v1.1.0") {
  const exact = new RegExp(`refs/tags/${name.replace(/\./g, "\\.")}(\\^\\{\\})?$`);
  const lines = git(box.work, ["ls-remote", "--tags", "origin"])
    .split("\n")
    .filter(Boolean)
    .filter((l) => exact.test(l.split(/\s+/)[1] || ""));
  const line = lines.find((l) => l.endsWith("^{}")) || lines[lines.length - 1] || "";
  return line.split(/\s+/)[0] || "";
}

test("the landing moves the release tag onto the commit the rebase merge produced, with no hand step", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const claimed = git(box.linked, ["rev-parse", "HEAD"]);
    assert.equal(peeled(box), claimed, "the fixture starts where a real branch does: the claim is on the pre-merge sha");

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    assert.notEqual(merged, claimed, "a rebase merge re-creates the bump commit under a new sha");
    assert.match(text, /land-pr: moved [0-9a-f]{10} -> [0-9a-f]{10} on origin \(--force\)/);
    assert.match(text, new RegExp(`land-pr: done .*tag v1\\.1\\.0 at ${merged.slice(0, 7)}`));
    assert.equal(peeled(box), merged, "origin's tag names the merged commit, not the branch's pre-merge one");

    // The second run finds the anchor right: nothing is force-pushed, nothing is merged, nothing is committed.
    const tip = git(box.work, ["rev-parse", "HEAD"]);
    const again = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const againText = `${again.stdout || ""}${again.stderr || ""}`;
    assert.equal(again.status, 0, againText);
    assert.match(againText, /land-pr: v1\.1\.0 is already at [0-9a-f]{10} on origin/);
    assert.equal(peeled(box), merged);
    assert.equal(git(box.work, ["rev-parse", "HEAD"]), tip);
  } finally {
    box.done();
  }
});

// The defect behind this file's newest half: a turnover branch that merged main into itself carries merge commits,
// and GitHub refuses to REBASE such a branch - PR #956 hit it and the landing could not run at all. The content can
// still land as one squash. These two tests drive that fallback, and the one after proves the tool refuses to call
// the landing finished when the squash did not carry the branch.
test("a rebase GitHub refuses falls back to squash and admin, and proves the squash carried the branch whole", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox({ state: "OPEN", mergeCommit: null }, { refuseRebase: true });
  try {
    const branchTree = git(box.linked, ["rev-parse", "HEAD^{tree}"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // The rebase was tried first, was refused, and the squash was asked for with the admin bypass too.
    assert.deepEqual(
      box.calls().filter((l) => l.startsWith("pr merge")),
      ["pr merge 7 --rebase --admin", "pr merge 7 --squash --admin"],
      text,
    );
    assert.match(text, /GitHub refused the rebase merge - GraphQL: This branch can't be rebased because it has merge commits/);
    assert.match(text, /falling back to --squash --admin/);
    assert.match(text, /land-pr: PR #7 is MERGED - merge commit [0-9a-f]{7} via squash/);
    assert.match(text, /the merged tree [0-9a-f]{7} is byte-identical to the branch tip [0-9a-f]{7}/);
    assert.match(text, /done - PR #7 landed at [0-9a-f]{7} via squash/);
    assert.match(text, /changelog --check reads current - 2 releases/);

    // main carries ONE squash commit with no second parent, and its tree is the branch's. Compare that commit, not
    // HEAD: the render adds one CHANGELOG.md commit on top of it.
    const head = git(box.work, ["rev-parse", "HEAD"]);
    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), head);
    assert.equal(git(box.work, ["rev-parse", `${merged}^{tree}`]), branchTree);
    assert.equal(git(box.work, ["rev-list", "--parents", "-n1", merged]).split(" ").length, 2, "one parent, so a squash not a merge");

    // The render still rode along, and it is still one file.
    assert.deepEqual(git(box.work, ["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean), ["CHANGELOG.md"]);
    assert.match(readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8"), /## v1\.1\.0 /);
  } finally {
    box.done();
  }
});

test("a squash that did not carry the branch is refused before the checkout moves or anything is rendered", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox({ state: "OPEN", mergeCommit: null }, { refuseRebase: true, squashDrops: true });
  try {
    const before = git(box.work, ["rev-parse", "HEAD"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    assert.match(text, /the merged tree [0-9a-f]{7} is neither the branch tip [0-9a-f]{7} nor the merge of origin\/main and it \([0-9a-f]{7}\)/);
    assert.match(text, /differs: M\s+package\.json/);
    assert.match(text, /the merge HAS happened, but the landing did not carry the branch whole/);
    assert.doesNotMatch(text, /land-pr: done/);

    // Nothing was fast-forwarded, rendered or tagged: the proof runs before the checkout moves.
    assert.equal(git(box.work, ["rev-parse", "HEAD"]), before);
    assert.equal(readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8"), "# Changelog\n");
    assert.equal(box.calls().filter((l) => l.startsWith("pr merge")).length, 2);
  } finally {
    box.done();
  }
});

// The landing prompt's command, run as written: a squash is the route the reader asked for, so it is asked for
// FIRST and no rebase is tried behind it. The fake host below makes one squash commit whose tree is the branch's,
// which is what the tool must prove before it moves the checkout or renders.
test("a branch whose bump was taken moves the number at landing and says which number it moved to", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(undefined, { otherLanding: true });
  try {
    const check = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const checkText = `${check.stdout || ""}${check.stderr || ""}`;
    assert.equal(check.status, 0, checkText);
    assert.match(checkText, /the branch's bump 1\.1\.0 is already carried by origin\/main \(1\.1\.0\)/, "the finding is named");
    assert.match(checkText, /the number must move to 1\.2\.0 \(--check writes nothing\)/, "and the number it would move to");
    assert.equal(JSON.parse(git(box.work, ["show", "main:package.json"])).version, "1.1.0", "--check writes nothing");

    const r = await box.run("7", "--squash", "--admin", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${checkText}${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.match(text, /land-pr: the bump PR #7 carried \(1\.1\.0\) is already on origin\/main \(1\.1\.0\)/);
    assert.match(text, /so the number moved to 1\.2\.0 \(commit [0-9a-f]{7} pushed to feature\)/);
    assert.match(text, /changelog --check reads current - \d+ releases/);

    // The branch was pushed with the moved number, so the merge carried it like any other bump.
    assert.equal(git(box.work, ["log", "-1", "--format=%s", "feature"]), "chore: 1.2.0 - the version this landing carries");
    assert.equal(git(box.work, ["rev-parse", "feature"]), git(box.work, ["rev-parse", "origin/feature"]), "the move was pushed");

    // Main carries the number, and the release tag names the commit that first declared it - the squash commit,
    // whose parent is the other landing's 1.1.0.
    const state = JSON.parse(readFileSync(box.stateFile, "utf8"));
    const merged = state.view.mergeCommit.oid;
    assert.equal(JSON.parse(git(box.work, ["show", `${merged}:package.json`])).version, "1.2.0");
    assert.equal(JSON.parse(git(box.work, ["show", `${merged}^:package.json`])).version, "1.1.0");
    assert.equal(git(box.work, ["rev-parse", "v1.2.0^{commit}"]), merged, "the tag names the declaring commit, not the render tip");

    // And the changelog's release for 1.2.0 carries this landing, one section above the other lane's 1.1.0.
    const changelog = readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8");
    assert.match(changelog, /## v1\.2\.0 /);
    const section = changelog.slice(changelog.indexOf("## v1.2.0 "), changelog.indexOf("## v1.1.0 "));
    assert.match(section, /squash: feature/, "this landing is named under the number it moved to");
  } finally {
    box.done();
  }
});

test("--squash lands the PR as one squash commit, with the admin bypass, and never tries the rebase first", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const branchTree = git(box.linked, ["rev-parse", "HEAD^{tree}"]);
    const before = git(box.work, ["rev-parse", "main"]);
    const r = await box.run("7", "--squash", "--admin", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    assert.deepEqual(box.calls().filter((l) => l.startsWith("pr merge")), ["pr merge 7 --squash --admin"], text);
    assert.match(text, /land-pr: PR #7 is MERGED - merge commit [0-9a-f]{7} via squash/);
    assert.match(text, /the merged tree [0-9a-f]{7} is byte-identical to the branch tip [0-9a-f]{7}/);
    assert.match(text, /changelog --check reads current - 2 releases/);
    assert.match(text, /done - PR #7 landed at [0-9a-f]{7} via squash/);

    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    assert.equal(git(box.work, ["rev-parse", `${merged}^{tree}`]), branchTree, "the squash carried the branch whole");
    assert.equal(git(box.work, ["rev-list", "--parents", "-n1", merged]).split(" ").length, 2, "one parent, so a squash not a merge");
    assert.notEqual(git(box.work, ["rev-parse", "HEAD"]), before, "the primary checkout moved to the landed tip");
  } finally {
    box.done();
  }
});

// The defect this file's newest half exists for: the panel commits a reaped run's files as
// `wip: row <id> salvaged from run <run>`, and a rebase merge replays that machine subject onto main as its own
// commit. The landing folds it into the commit that follows it, before the merge, and names the fold.
test("a salvage commit is folded into its successor before the merge, and main carries no wip: subject", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(undefined, { salvage: true });
  try {
    const tree = git(box.linked, ["rev-parse", "HEAD^{tree}"]);
    assert.match(git(box.work, ["log", "--format=%s", "feature"]), /wip: row 1112 salvaged from run run_/, "the fixture starts as the defect");

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.match(
      text,
      /land-pr: folded [0-9a-f]{7} "wip: row 1112 salvaged from run run_[0-9a-f]+" into [0-9a-f]{7} "feat: the capability this landing carries, and its version"/,
      "the land log names the commit folded and the commit it was folded into",
    );
    assert.match(text, /land-pr: the branch feature was rewritten [0-9a-f]{7} -> [0-9a-f]{7} and force-pushed to origin/);
    assert.match(text, /the merged tree [0-9a-f]{7} is byte-identical to the branch tip [0-9a-f]{7}/, "the byte-identical-tree proof still runs");
    assert.match(text, /changelog --check reads current - 2 releases/);

    // The branch the merge carried no longer has the machine commit, and no content moved: the tip's tree is the
    // one the branch had before the fold.
    assert.doesNotMatch(git(box.work, ["log", "--format=%s", "origin/feature"]), /wip:|salvaged from run/, "the folded branch carries no machine subject");
    assert.equal(git(box.work, ["rev-parse", "origin/feature^{tree}"]), tree, "the fold changed no content");

    // main carries the fold's successor, not the salvage commit, at the branch's own tree.
    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    assert.doesNotMatch(git(box.work, ["log", "--format=%s", "origin/main"]), /wip:|salvaged from run/, "the base never carries the salvage subject");
    assert.equal(git(box.work, ["rev-parse", `${merged}^{tree}`]), tree, "the landing carried the branch whole");

    // And the release the landing rendered lists the feature commit, never the machine one.
    const changelog = readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8");
    const section = changelog.slice(changelog.indexOf("## v1.1.0 "), changelog.indexOf("## v1.0.0 "));
    assert.match(section, /feat: the capability this landing carries, and its version/);
    assert.doesNotMatch(section, /wip:|salvaged from run/);
  } finally {
    box.done();
  }
});

// --check reports the fold the landing would make and writes nothing: the branch, the remote and the file are
// exactly where the check found them.
test("--check reports the fold it would make and writes nothing", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(undefined, { salvage: true });
  try {
    const before = git(box.linked, ["rev-parse", "HEAD"]);
    const r = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.match(text, /land-pr: would fold [0-9a-f]{7} "wip: row 1112 salvaged from run run_[0-9a-f]+" into [0-9a-f]{7} "feat: the capability this landing carries, and its version" so no salvage subject reaches main \(--check writes nothing\)/);
    assert.equal(git(box.linked, ["rev-parse", "HEAD"]), before, "the check rewrote nothing");
    assert.match(git(box.work, ["log", "--format=%s", "origin/feature"]), /wip: row 1112/, "the remote branch is untouched");
  } finally {
    box.done();
  }
});
});
