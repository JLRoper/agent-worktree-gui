// The one command a landing runs, pinned where it decides: the ten steps, the refusals that must happen before
// anything moves, and one real repository where the whole landing runs against a throwaway origin and a stand-in gh.
//
// The defect this file is about is a cost, not a crash: a landing brief was ten hand commands, and two runs spent
// 59 minutes each and pushed nothing - one burned its context in sleep 150/180/240 loops chasing a runaway test,
// the other re-ran one verify script seven times after each patch. So the rules that made those runs expensive are
// pinned here as well as implemented: no test command inside the landing, no wait longer than ten seconds, no edit
// under docs/reports. A landing that also tests is a landing that can stall, and a stall is the thing being fixed.
//
// The refusals are the part that has to happen FIRST: a dirty tree, a tree on another branch, or a commit the
// branch does not carry is refused before a fetch is acted on, so a landing that says no has moved nothing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { STEPS, landOnePlan, parseArgs, stepText, versionFrom } from "../tools/land-one.mjs";
import { ROOT, configureRepo, git, ran } from "../tools/panel-testkit.mjs";

const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);

// ---------- the pure half ----------

test("parseArgs takes one branch, repeatable cherry-picks and the three levels, and refuses the rest", () => {
  const bare = parseArgs([]);
  assert.equal(bare.branch, null, "no branch names the one this tree is on");
  assert.equal(bare.base, "main");
  assert.equal(bare.remote, "origin");
  assert.equal(bare.level, "patch", "the default bump is a patch; the judgement is the landing agent's");
  assert.equal(bare.dry, false);

  const full = parseArgs(["wtgui/row-7", "--cherry-pick", "abc1234,def5678", "--cherry-pick", "0a1b2c3", "--level", "minor", "--dry-run", "--base", "trunk", "--squash"]);
  assert.equal(full.branch, "wtgui/row-7");
  assert.deepEqual(full.picks, ["abc1234", "def5678", "0a1b2c3"], "a comma list and a second flag both add picks");
  assert.equal(full.level, "minor");
  assert.equal(full.base, "trunk");
  assert.equal(full.dry, true);
  assert.equal(full.squash, true);

  assert.equal(parseArgs(["--check"]).dry, true, "--check is the same judgement as --dry-run");
  assert.throws(() => parseArgs(["--nope"]), /unknown argument/);
  assert.throws(() => parseArgs(["a", "b"]), /one branch at a time/);
  assert.throws(() => parseArgs(["--level", "huge"]), /--level must be patch \| minor \| major/);
  assert.throws(() => parseArgs(["--base", ""]), /--base needs a branch name/);
});

test("the transcript has ten numbered steps, and the failure line names the one that failed", () => {
  const text = stepText("main", "origin");
  assert.equal(text.length, 10);
  assert.equal(STEPS.length, 10, "the step list a failure indexes into has ten entries");
  assert.equal(text[0], "refuse a tree that is not clean");
  assert.equal(text[1], "fetch origin/main");
  assert.equal(text[2], "fast-forward or cut from origin/main");
  assert.match(text[4], /raise the version above origin\/main/);
  assert.match(text[6], /push the branch and the tag in one push/);
  assert.match(text[9], /MERGED and find every touched file on origin\/main/);
  // The list a failure names and the list the transcript prints are the same ten, in the same order.
  for (let i = 0; i < 10; i += 1) assert.ok(text[i].length > 0 && STEPS[i].length > 0);
  assert.match(STEPS[9], /read the PR back/);
});

const clean = { branch: "wtgui/row-7", current: "wtgui/row-7", base: "main", remote: "origin", ownCommits: 2, containsBase: true };

test("a dirty tree or a half-finished cherry-pick is refused at step 1, before anything is fetched into a decision", () => {
  const dirty = landOnePlan({ ...clean, dirty: [" M package.json", " M lib/x.js"] });
  assert.equal(dirty.action, "refuse");
  assert.equal(dirty.step, 1);
  assert.match(dirty.why, /2 tracked changes \( M package\.json; M lib\/x\.js\)/);
  assert.match(dirty.why, /nothing may be in the way when it starts/);

  const one = landOnePlan({ ...clean, dirty: ["M lib/x.js"] });
  assert.match(one.why, /1 tracked change \(M lib\/x\.js\)/, "one change is singular, and the count is the count");

  const mid = landOnePlan({ ...clean, inProgress: ["cherry-pick"] });
  assert.equal(mid.step, 1);
  assert.match(mid.why, /a cherry-pick is in progress in this tree/);

  // Untracked files are not dirt: they cannot enter a cherry-pick, a bump commit or a tag.
  assert.notEqual(landOnePlan({ ...clean, dirty: [] }).action, "refuse");
});

test("the plan refuses a tree on another branch, or a pick the branch does not carry, naming the step each belongs to", () => {
  const elsewhere = landOnePlan({ ...clean, current: "main" });
  assert.equal(elsewhere.action, "refuse");
  assert.equal(elsewhere.step, 3);
  assert.match(elsewhere.why, /this tree is on main, not wtgui\/row-7/);

  const detached = landOnePlan({ ...clean, current: null });
  assert.equal(detached.step, 3);
  assert.match(detached.why, /detached HEAD/);

  const missing = landOnePlan({ ...clean, containsBase: false, picks: ["abc1234", "def5678", "aaa1111", "bbb2222"], missingPicks: ["def5678", "aaa1111", "bbb2222", "ccc3333"] });
  assert.equal(missing.action, "refuse");
  assert.equal(missing.step, 4);
  assert.match(missing.why, /def5678, aaa1111, bbb2222 and 1 more are not commits wtgui\/row-7 carries/);
});

test("the three routes: fast-forward, merge the branch, or cut a landing branch and cherry-pick", () => {
  const ff = landOnePlan({ ...clean, ownCommits: 0, behind: 3, containsBase: false });
  assert.equal(ff.action, "run");
  assert.equal(ff.route, "ff");
  assert.equal(ff.landingBranch, "wtgui/row-7");
  assert.match(ff.why, /fast-forward wtgui\/row-7 the 3 commits to origin\/main/);

  const merge = landOnePlan(clean);
  assert.equal(merge.action, "run");
  assert.equal(merge.route, "merge");
  assert.equal(merge.landingBranch, "wtgui/row-7");
  assert.match(merge.why, /already contains origin\/main; 2 commits to land/);

  const cut = landOnePlan({ ...clean, containsBase: false, picks: ["abc1234", "def5678"] });
  assert.equal(cut.action, "run");
  assert.equal(cut.route, "cut");
  assert.equal(cut.landingBranch, "land/wtgui/row-7");
  assert.equal(cut.step, 3);
  assert.match(cut.why, /cut land\/wtgui\/row-7 from origin\/main and cherry-pick 2 commits/);

  // The dry run plans the same route and says so without promising to act.
  assert.equal(landOnePlan({ ...clean, mode: "dry" }).action, "dry");
  assert.equal(landOnePlan({ ...clean, containsBase: false, picks: ["abc1234"], mode: "dry" }).action, "dry");
});

test("the plan refuses a branch with nothing to land, a diverged branch with no picks, and picks on a branch that already contains the base", () => {
  const empty = landOnePlan({ ...clean, ownCommits: 0, behind: 0 });
  assert.equal(empty.action, "refuse");
  assert.equal(empty.step, 3);
  assert.match(empty.why, /adds no commits on top of origin\/main - there is nothing to land/);

  const diverged = landOnePlan({ ...clean, ownCommits: 4, containsBase: false });
  assert.equal(diverged.action, "refuse");
  assert.equal(diverged.step, 3);
  assert.match(diverged.why, /does not contain origin\/main and carries 4 commits of its own/);
  assert.match(diverged.why, /--cherry-pick <sha>/, "the refusal names the route that would work");

  const both = landOnePlan({ ...clean, picks: ["abc1234"] });
  assert.equal(both.action, "refuse");
  assert.equal(both.step, 4);
  assert.match(both.why, /already contains origin\/main, so nothing is cut from it/);
});

test("versionFrom reads the one line, and invents no number", () => {
  assert.equal(versionFrom('{\n  "name": "x",\n  "version": "1.202.26"\n}\n'), "1.202.26");
  assert.equal(versionFrom('{"version":"2.0.0"}'), "2.0.0");
  assert.equal(versionFrom('{\n  "name": "x"\n}\n'), null);
  assert.equal(versionFrom(""), null);
});

test("the landing source itself runs no test, waits no longer than ten seconds and writes no report", () => {
  const src = readFileSync(path.join(ROOT, "tools", "land-one.mjs"), "utf8");
  // FORBIDDEN inside the landing, and a pipeline nobody re-checks is how a forbidden thing comes back.
  assert.doesNotMatch(src, /\bnpm (run )?test\b/, "no npm test, and no npm run test:*");
  assert.doesNotMatch(src, /node --test/, "no test runner");
  assert.doesNotMatch(src, /["'`]test:/, "no npm script that is a test");
  assert.doesNotMatch(src, /docs\/reports/, "a landing edits no report");
  assert.doesNotMatch(src, /writeFileSync|appendFileSync|rmSync/, "the landing writes no file of its own: version.mjs owns the bump");
  const waits = [...src.matchAll(/sleep\((\d+)\)/g)].map((m) => Number(m[1]));
  assert.ok(waits.length, "the one wait - for GitHub's mergeability - is explicit");
  for (const ms of waits) assert.ok(ms <= 10_000, `a wait of ${ms}ms is longer than the ten-second ceiling`);
});

// ---------- the real half: a throwaway origin, a linked tree and a stand-in gh ----------

function copyTools(dest) {
  mkdirSync(path.join(dest, "tools"), { recursive: true });
  // THE LANDING'S OWN IMPORTS, copied whole: land-pr.mjs imports the landing receipt's verifier
  // (tools/verify-landing.mjs, row 1576), and that imports lib/landing-receipt.js. A fixture that omits them dies at
  // module resolution before the landing can refuse anything.
  for (const f of [
    "land-one.mjs",
    "land-pr.mjs",
    "report-landing-version.mjs",
    "verify-landing.mjs",
    // The box stamp verify-landing.mjs imports for the sweep's box judgment (queue row 1698): a fixture without it
    // dies at module resolution before the landing can refuse anything.
    "landing-scratch-owner.mjs",
    // The lander's own-scratch inventory (queue row 1760): verify-landing.mjs and land-pr.mjs both
    // import it, and a fixture without it dies at module resolution before the landing can do anything.
    "landing-own-scratch.mjs",
    "land.mjs",
    "changelog.mjs",
    "changelog-scope.mjs",
    "changelog-scope.json",
    "release-history.mjs",
    "release-tag.mjs",
    "verify-version-tags.mjs",
    "version.mjs",
    "version-number.mjs",
    "land-version.mjs",
  ]) {
    writeFileSync(path.join(dest, "tools", f), readFileSync(path.join(ROOT, "tools", f), "utf8").split(CR + LF).join(LF), "utf8");
  }
  mkdirSync(path.join(dest, "lib"), { recursive: true });
  writeFileSync(path.join(dest, "lib", "landing-receipt.js"), readFileSync(path.join(ROOT, "lib", "landing-receipt.js"), "utf8").split(CR + LF).join(LF), "utf8");
  // THE FOURTH IMPORT (row 1720, found red here on 2026-12-31): land-pr.mjs imports `lib/spawn-target.js` to find the
  // tree that owns a branch, and this fixture copied only the receipt. The landing died at step 9 with
  // ERR_MODULE_NOT_FOUND, which is this list's defect and not the landing's.
  writeFileSync(path.join(dest, "lib", "spawn-target.js"), readFileSync(path.join(ROOT, "lib", "spawn-target.js"), "utf8").split(CR + LF).join(LF), "utf8");
}

// The stand-in host. `pr view` answers with the state file (and says "no pull request" until `pr create` has run),
// `pr create` writes the pull request GitHub would have made, and `pr merge` does to the bare origin what a rebase
// merge does: re-create the branch's commit on the base. Every call is appended to a log, so the test can assert
// that one PR was opened, not two.
const FAKE_GH = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const argv = process.argv.slice(2);
const state = JSON.parse(readFileSync(process.env.WTGUI_FAKE, "utf8"));
appendFileSync(state.log, argv.join(" ") + "\\n");
const gitOut = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const save = (next) => writeFileSync(process.env.WTGUI_FAKE, JSON.stringify(next, null, 2));
if (argv[0] === "pr" && argv[1] === "view") {
  if (!state.view) {
    console.error("no pull requests found for branch");
    process.exit(1);
  }
  console.log(JSON.stringify(state.view));
  process.exit(0);
}
if (argv[0] === "pr" && argv[1] === "create") {
  const head = gitOut("-C", state.linked, "rev-parse", state.branch);
  const view = {
    number: 7,
    url: "https://example.invalid/JTest/sandbox/pull/7",
    state: "OPEN",
    mergeCommit: null,
    baseRefName: "main",
    headRefName: state.branch,
    headRefOid: head,
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
  };
  save({ ...state, view });
  console.log(view.url);
  process.exit(0);
}
if (argv[0] === "pr" && argv[1] === "merge") {
  const branch = state.branch;
  execFileSync("git", ["-C", state.linked, "commit", "-q", "--amend", "--no-edit"], {
    stdio: "ignore",
    env: { ...process.env, GIT_COMMITTER_DATE: "2027-01-01T00:00:00 +0000" },
  });
  const tip = gitOut("-C", state.linked, "rev-parse", "HEAD");
  execFileSync("git", ["-C", state.linked, "push", "-q", state.bare, branch + ":refs/heads/main"], { stdio: "ignore" });
  save({ ...state, view: { ...state.view, state: "MERGED", mergeCommit: { oid: tip } } });
  console.log("merged " + tip);
  process.exit(0);
}
console.error("fake gh: unsupported " + argv.join(" "));
process.exit(2);
`;

function sandbox({ mainMoved = false } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-land-one-"));
  const bare = path.join(dir, "origin.git");
  const work = path.join(dir, "work");
  const linked = path.join(dir, "linked");
  mkdirSync(work, { recursive: true });
  git(dir, ["init", "-q", "--bare", "-b", "main", bare]);
  git(dir, ["init", "-q", "-b", "main", work]);
  configureRepo(work);
  git(work, ["config", "core.autocrlf", "false"]);
  git(work, ["remote", "add", "origin", bare.replace(/\\/g, "/")]);
  // A GitHub remote for the render's links: the base's file carries them and changelog.mjs refuses without one. The
  // address is assembled from parts so a redacting transcript can never turn it into a different host.
  git(work, ["remote", "add", "github", ["git", "github.com:JTest/sandbox.git"].join(String.fromCharCode(64))]);
  copyTools(work);
  writeFileSync(path.join(work, "package.json"), `{\n  "name": "sandbox",\n  "version": "1.0.0",\n  "private": true\n}\n`, "utf8");
  writeFileSync(path.join(work, "CHANGELOG.md"), "# Changelog\n", "utf8");
  mkdirSync(path.join(work, "lib"), { recursive: true });
  writeFileSync(path.join(work, "lib", "base.js"), "export const base = 1;\n", "utf8");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "feat: the first capability, so a release has something to name"]);
  git(work, ["push", "-q", "-u", "origin", "main"]);
  git(work, ["checkout", "-q", "-b", "feature"]);
  writeFileSync(path.join(work, "lib", "thing.js"), "export const thing = 2;\n", "utf8");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "feat: the capability this landing carries"]);
  const featureTip = git(work, ["rev-parse", "HEAD"]);
  git(work, ["push", "-q", "origin", "feature"]);
  if (mainMoved) {
    // The base moves after the branch was cut, so the branch no longer contains it: the only route that lands
    // this branch is a landing branch cut from the base with the work cherry-picked onto it.
    git(work, ["checkout", "-q", "main"]);
    writeFileSync(path.join(work, "lib", "base.js"), "export const base = 3;\n", "utf8");
    git(work, ["commit", "-q", "-am", "fix: the base moved after the branch was cut"]);
    git(work, ["push", "-q", "origin", "main"]);
  }
  git(work, ["checkout", "-q", "main"]);
  git(work, ["worktree", "add", "-q", linked, "feature"]);

  const stateFile = path.join(dir, "gh.json");
  const log = path.join(dir, "gh.log");
  writeFileSync(log, "", "utf8");
  writeFileSync(stateFile, JSON.stringify({ view: null, bare, linked, branch: "feature", log }, null, 2), "utf8");
  writeFileSync(path.join(dir, "fake-gh.mjs"), FAKE_GH.trimStart(), "utf8");

  return {
    dir,
    work,
    linked,
    featureTip,
    stateFile,
    log,
    calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean),
    run: (...args) =>
      spawnSync(process.execPath, [path.join(linked, "tools", "land-one.mjs"), ...args], {
        cwd: linked,
        encoding: "utf8",
        env: { ...process.env, WTGUI_FAKE: stateFile, GIT_TERMINAL_PROMPT: "0", WAG_STATE_DIR: path.join(path.dirname(stateFile), "state") },
        windowsHide: true,
      }),
    done: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("a dirty tree is refused at step 1 and the landing moves nothing", () => {
  const box = sandbox();
  try {
    writeFileSync(path.join(box.linked, "lib", "thing.js"), "export const thing = 99;\n", "utf8");
    const head = git(box.linked, ["rev-parse", "HEAD"]);
    const r = box.run("--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    assert.match(text, /step 1\/10 {2}refuse a tree that is not clean/);
    assert.match(text, /FAILED at step 1\/10 refuse a tree that is not clean - the tree carries 1 tracked change/);
    // Nothing moved: not the branch, not a tag, not the remote, and gh was never asked anything.
    assert.equal(git(box.linked, ["rev-parse", "HEAD"]), head);
    assert.equal(git(box.linked, ["status", "--porcelain"]).includes("lib/thing.js"), true, "the edit is still there for its owner");
    assert.deepEqual(box.calls(), [], "a refused landing opens no pull request");
    const tags = spawnSync("git", ["--git-dir", path.join(box.dir, "origin.git"), "tag", "-l"], { encoding: "utf8" });
    assert.equal(tags.stdout.trim(), "", "a refused landing pushes no tag");
  } finally {
    box.done();
  }
});

test("--dry-run prints the ten steps for a branch cut from the moved base and writes nothing", () => {
  const box = sandbox({ mainMoved: true });
  try {
    const head = git(box.linked, ["rev-parse", "HEAD"]);
    const baseBefore = git(box.work, ["rev-parse", "origin/main"]);
    const r = box.run("--dry-run", "--cherry-pick", box.featureTip, "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    // Every step printed, in order, and the cut route named in the step that would make it.
    const steps = [...text.matchAll(/land-one: step (\d+)\/10/g)].map((m) => Number(m[1]));
    assert.deepEqual(steps, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], text);
    assert.match(text, /cut land\/feature from origin\/main and cherry-pick 1 commit/);
    assert.match(text, /would cherry-pick [0-9a-f]{40} onto land\/feature/);
    assert.match(text, /would push HEAD:refs\/heads\/land\/feature and refs\/tags\/v<the bump> in one --atomic push to origin/);
    assert.match(text, /dry run - nothing was written, nothing was tagged, nothing was pushed, no pull request was opened/);
    // Nothing was written, tagged, pushed or asked of gh.
    assert.equal(git(box.linked, ["rev-parse", "HEAD"]), head);
    assert.equal(ran(box.linked, ["rev-parse", "--verify", "--quiet", "refs/heads/land/feature"]), false, "no landing branch was cut");
    assert.equal(git(box.linked, ["tag", "-l"]), "", "no tag was made");
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), baseBefore);
    assert.deepEqual(box.calls(), []);
  } finally {
    box.done();
  }
});

test("one run lands the branch: bump, tag, one push, one PR, land:pr, and a read-back that reads MERGED", () => {
  const box = sandbox();
  try {
    const r = box.run("--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // The ten steps, in order, and the route this branch earns.
    const steps = [...text.matchAll(/land-one: step (\d+)\/10/g)].map((m) => Number(m[1]));
    assert.deepEqual(steps, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], text);
    assert.match(text, /feature already contains origin\/main; 1 commit to land/);

    // The bump happened above the base and was anchored, then both refs left in one push.
    const mainPkg = JSON.parse(git(box.work, ["show", "origin/main:package.json"]));
    assert.equal(mainPkg.version, "1.0.1", "the landing raised the version above the base");
    assert.match(text, /pushed feature and v1\.0\.1 in one atomic push/);
    // The anchor names the commit that FIRST DECLARED the number. Under the version-ownership rule (row 1577) the
    // merge carries the base's number and the landing's own bump commit is the one that declares 1.0.1, so the tag
    // names that commit - a descendant of the merge - and no earlier commit in its history declares the number.
    const pr = JSON.parse(readFileSync(box.stateFile, "utf8")).view;
    const tagSha = git(box.work, ["rev-parse", "refs/tags/v1.0.1^{commit}"]);
    assert.equal(JSON.parse(git(box.work, ["show", `${tagSha}:package.json`])).version, "1.0.1", "the tag names the commit that declares 1.0.1");
    assert.notEqual(JSON.parse(git(box.work, ["show", `${tagSha}^:package.json`])).version, "1.0.1", "and no commit before it does");
    git(box.work, ["merge-base", "--is-ancestor", pr.mergeCommit.oid, tagSha]);

    // One PR was opened, never two, and it is the project's landing route.
    assert.equal(box.calls().filter((l) => l.startsWith("pr create")).length, 1, box.calls().join("\n"));
    assert.equal(box.calls().filter((l) => l.startsWith("pr merge")).length, 1, "one merge, through land:pr");
    assert.ok(box.calls().some((l) => l.startsWith("pr merge 7 --rebase --admin")), box.calls().join("\n"));

    // The read-back is the last word: the PR reads MERGED, and every touched file is on the base.
    assert.match(text, /PR #7 reads MERGED at [0-9a-f]{7}/);
    assert.match(text, /[0-9]+ touched files? present on origin\/main/);
    assert.match(text, /land-one: done - PR #7 landed at [0-9a-f]{7}, v1\.0\.1 at [0-9a-f]{7}/);
    assert.equal(git(box.work, ["cat-file", "-t", "origin/main:lib/thing.js"]), "blob");
    assert.equal(git(box.work, ["status", "--porcelain", "-uno"]), "", "the landing left no tracked change behind");
  } finally {
    box.done();
  }
});
