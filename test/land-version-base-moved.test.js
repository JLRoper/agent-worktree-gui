// A BASE THAT MOVES BETWEEN THE ALIGNMENT AND THE WRITE (queue row 1593).
//
// The version is announced before the merge and written after it. Measured on PR #1664: the lander announced 3.59.0,
// three landings merged between its rebase and its merge, its version step never ran, and main stayed at 3.58.0 with
// a report page claiming 3.59.0. Two things are pinned here, on real repositories and with no stand-in host:
//
//   1. THE PAGE CARRIES THE NUMBER THE LANDING WILL WRITE, not the base's. The alignment used to be handed the
//      target's number, which is how a landing whose base moved landed a page one release low (the hand repair that
//      became PR #1666).
//   2. THE WRITE RE-READS THE BASE. Main advances between the alignment and the write; the number is resolved from
//      the base AS IT IS, written into package.json, tagged at the commit that declares it, and one run later the
//      step reads as nothing owed - no second bump.
//   3. THE REFUSAL. A number the base already carries, with no record of this landing writing it, is refused and
//      nothing is written; a record whose number is spent and whose level did not survive refuses instead of guess.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { alignBranch, applyTakeover, versionField } from "../tools/land-version.mjs";
import { landingNumber, takeoverPlan, takeoverStep } from "../tools/land-version.mjs";
import { landingOwnedDelta, changelogOnlyDelta, resolveMovedBase } from "../tools/land-pr.mjs";
import { writeLandingVersions } from "../tools/report-landing-version.mjs";

const EM = String.fromCharCode(8212);
const DOT = String.fromCharCode(183);
const PAGE = "docs/reports/the-feature.html";
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.test",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.test",
  GIT_TERMINAL_PROMPT: "0",
};
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: ENV, stdio: ["ignore", "pipe", "pipe"] }).trim();
const tryGit = (cwd, ...args) => {
  try {
    return git(cwd, ...args);
  } catch {
    return null;
  }
};

// No trailing newline: this repository's landed files have none (the lander reads and writes them trimmed), and a
// fixture whose bytes disagree with that would conflict on the very files the landing rewrites.
const PKG = (v) => `{\n  "name": "sandbox",\n  "version": "${v}",\n  "private": true\n}`;
const CHANGE = (version, note) =>
  [
    "# Changelog",
    "",
    `## v${version} ${EM} 2026-12-29 ${DOT} 1 commit`,
    "",
    "### Changed",
    "",
    `- ${note}`,
  ].join("\n");
const page = (v) =>
  [
    "<!doctype html>",
    "<html><head>",
    `<meta name="landing-version" content="${v}">`,
    "<title>the feature</title>",
    "</head><body><h1>the feature</h1></body></html>",
  ].join("\n");
const pageClaim = (root, ref = null) => {
  const file = path.join(root, PAGE);
  const text = ref ? git(root, "show", `${ref}:${PAGE}`) : readFileSync(file, "utf8");
  const m = /landing-version" content="([^"]+)"/.exec(text);
  return m ? m[1] : null;
};
const versionAt = (root, ref) => versionField(git(root, "show", `${ref}:package.json`));

function buildRepo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-1593-base-moved-"));
  const bare = path.join(dir, "origin.git");
  const work = path.join(dir, "work");
  mkdirSync(work, { recursive: true });
  git(dir, "init", "-q", "--bare", "-b", "main", bare);
  git(dir, "init", "-q", "-b", "main", work);
  git(work, "config", "core.autocrlf", "false");
  git(work, "remote", "add", "origin", bare.replace(/\\/g, "/"));
  // The renderer takes every release heading's commit and compare links from the repository's GitHub remote.
  git(work, "remote", "add", "github", "git@github.com:JTest/sandbox.git");
  writeFileSync(path.join(work, "package.json"), PKG("1.0.0"));
  writeFileSync(path.join(work, "CHANGELOG.md"), CHANGE("1.0.0", "the release before this landing"));
  writeFileSync(path.join(work, "app.txt"), "the first capability");
  git(work, "add", "-A");
  git(work, "commit", "-q", "-m", "feat: the first capability");
  git(work, "push", "-q", "-u", "origin", "main");

  // The branch: its capability, its report page, and its own bump to 1.1.0 (a minor, by the shape of the bump).
  git(work, "checkout", "-q", "-b", "feature", "main");
  writeFileSync(path.join(work, "feature.txt"), "the capability this landing carries");
  mkdirSync(path.join(work, "docs", "reports"), { recursive: true });
  writeFileSync(path.join(work, PAGE), page("1.1.0"));
  git(work, "add", "-A");
  // -f: this host's ignore file hides docs/reports, and the landing commits its own page the same way (row 1578).
  git(work, "add", "-f", "--", PAGE);
  git(work, "commit", "-q", "-m", "feat: the capability this landing carries");
  writeFileSync(path.join(work, "package.json"), PKG("1.1.0"));
  git(work, "commit", "-q", "-am", "chore: 1.1.0 - the version this landing carries");
  git(work, "push", "-q", "origin", "feature");
  const tip = git(work, "rev-parse", "feature");
  return { dir, bare, work, tip };
}

// The alignment exactly as the lander runs it: the pages are stamped with the LANDING's number (not the base's) and
// the branch's own copies of the two files are taken from the target.
function align(box, landingVersion) {
  const stamped = writeLandingVersions({ root: box.work, version: landingVersion, base: "origin/main", only: [PAGE] });
  assert.equal(stamped.ok, true, String(stamped.error));
  return alignBranch({
    root: box.work,
    baseRef: "origin/main",
    tipCommit: box.tip,
    branch: "feature",
    remote: "origin",
    targetVersion: versionAt(box.work, "origin/main"),
    targetText: git(box.work, "show", "origin/main:CHANGELOG.md"),
    pages: [PAGE],
  });
}

// A sibling landing reaches main, and the branch is replayed onto it the way GitHub's rebase merge does.
function siblingLands(box, version) {
  const box0 = path.join(box.dir, `sibling-${version}`);
  git(box.work, "worktree", "add", "-q", "--detach", box0, "origin/main");
  writeFileSync(path.join(box0, "package.json"), PKG(version));
  const text = readFileSync(path.join(box0, "CHANGELOG.md"), "utf8");
  const at = text.indexOf("\n## v");
  writeFileSync(path.join(box0, "CHANGELOG.md"), `${text.slice(0, at)}\n${CHANGE(version, "the sibling landing that reached main between the rebase and the merge")}${text.slice(at)}`);
  git(box0, "add", "-A");
  git(box0, "commit", "-q", "-m", `chore: ${version} - the version this landing carries`);
  const sha = git(box0, "rev-parse", "HEAD");
  git(box.work, "worktree", "remove", "--force", box0);
  git(box.work, "push", "-q", "--force", "origin", `${sha}:refs/heads/main`);
  git(box.work, "fetch", "-q", "--force", "origin", "+refs/heads/main:refs/remotes/origin/main");
  return sha;
}

function mergeOntoMovedBase(box) {
  const box1 = path.join(box.dir, "replay");
  git(box.work, "fetch", "-q", "--force", "origin", "+refs/heads/main:refs/remotes/origin/main");
  git(box.work, "worktree", "add", "-q", "--detach", box1, "feature");
  const base = git(box1, "merge-base", "refs/remotes/origin/main", "HEAD");
  git(box1, "rebase", "--onto", "refs/remotes/origin/main", base);
  const merged = git(box1, "rev-parse", "HEAD");
  git(box.work, "worktree", "remove", "--force", box1);
  git(box.work, "push", "-q", "--force", "origin", `${merged}:refs/heads/main`);
  git(box.work, "fetch", "-q", "--force", "--tags", "origin", "+refs/heads/main:refs/remotes/origin/main");
  // THE LANDER'S OWN FAST-FORWARD: the version step writes at the merged tip in the primary checkout, so the
  // checkout is moved to the base before the write - without this the write would land on the branch instead.
  git(box.work, "checkout", "-q", "main");
  git(box.work, "merge", "-q", "--ff-only", "origin/main");
  return merged;
}

test("the page the alignment carries names the landing's number, not the base's", { timeout: 120_000 }, () => {
  const box = buildRepo();
  try {
    const moved = align(box, "1.1.0");
    assert.equal(moved.ok, true, String(moved.why));
    assert.equal(pageClaim(box.work), "1.1.0", "the aligned page names the release this landing writes");
    assert.equal(versionAt(box.work, "feature"), "1.0.0", "the branch carries the base's number after the alignment");
  } finally {
    rmSync(box.dir, { recursive: true, force: true });
  }
});

test("main advances between the alignment and the write, and the announced number still lands, tagged at its declaring commit", { timeout: 180_000 }, () => {
  const box = buildRepo();
  try {
    assert.equal(align(box, "1.1.0").ok, true);
    siblingLands(box, "1.0.1");
    mergeOntoMovedBase(box);
    assert.equal(versionAt(box.work, "origin/main"), "1.0.1", "the base moved under the landing");
    assert.equal(tryGit(box.work, "rev-parse", "--verify", "--quiet", "v1.1.0^{commit}"), null, "no tag for the announced number exists yet");

    const entry = { version: "1.1.0", body: "### Added\n\n- the capability this landing carries, in its own words" };
    const record = { schema: "landing-version/1", pr: 7, level: "minor", version: "1.1.0", entries: [entry], pages: [PAGE], status: "pending" };
    const wrote = takeoverStep({ root: box.work, baseRef: "origin/main", remote: "origin", record, level: "minor", pages: [PAGE] });
    assert.equal(wrote.done, true, String(wrote.said || wrote.why));
    assert.equal(wrote.version, "1.1.0");
    assert.match(wrote.why, /wrote 1\.1\.0 into package\.json/);

    // THE NUMBER IN THE ROOT VERSION FILE, at the base the merge produced.
    assert.equal(versionAt(box.work, "origin/main"), "1.1.0");
    // THE TAG NAMES THE COMMIT THAT DECLARES IT, and that commit is on the base.
    const anchor = git(box.work, "rev-list", "-n1", "v1.1.0");
    assert.equal(versionAt(box.work, anchor), "1.1.0", "the tag anchors the commit that declares the number");
    assert.notEqual(versionAt(box.work, `${anchor}^`), "1.1.0", "and it is the commit that FIRST declared it");
    assert.equal(tryGit(box.work, "merge-base", "--is-ancestor", anchor, "origin/main"), "", "the anchor is on origin/main");
    // THE PAGE AGREES, and the file carries the section.
    assert.equal(pageClaim(box.work, "origin/main"), "1.1.0");
    const changelog = git(box.work, "show", "origin/main:CHANGELOG.md");
    assert.match(changelog, /^## v1\.1\.0 /m, changelog);
    assert.match(changelog, /- the capability this landing carries, in its own words/, "the entry the record names is placed under the number");

    // A RE-RUN CANNOT DOUBLE-BUMP: the record now says written, the base declares the number, the file carries it.
    const again = takeoverStep({
      root: box.work,
      baseRef: "origin/main",
      remote: "origin",
      record: { ...record, status: "written", mergeCommit: "0".repeat(40) },
      level: "minor",
      pages: [PAGE],
    });
    assert.equal(again.done, true, String(again.said || again.why));
    assert.deepEqual(again.carried, [], "a re-run writes nothing");
    assert.equal(versionAt(box.work, "origin/main"), "1.1.0", "and the number is unchanged");
  } finally {
    rmSync(box.dir, { recursive: true, force: true });
  }
});

test("a number the base already carries is refused at the write boundary, and nothing is written", { timeout: 120_000 }, () => {
  const box = buildRepo();
  try {
    assert.equal(align(box, "1.1.0").ok, true);
    siblingLands(box, "1.1.0");
    mergeOntoMovedBase(box);
    assert.equal(versionAt(box.work, "origin/main"), "1.1.0", "the sibling took the announced number");
    const before = git(box.work, "show", "origin/main:package.json");
    const changelogBefore = git(box.work, "show", "origin/main:CHANGELOG.md");

    // The write is asked for a number the base already declares, with no record that this landing wrote it.
    const refused = applyTakeover({ root: box.work, baseRef: "origin/main", remote: "origin", version: "1.1.0", entries: [] });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /package\.json/);
    assert.match(refused.error, /already declares 1\.1\.0/);
    assert.equal(git(box.work, "show", "origin/main:package.json"), before, "the root version file is untouched");
    assert.equal(tryGit(box.work, "rev-parse", "--verify", "--quiet", "v1.1.0^{commit}"), null, "no tag was written for a number this landing will not write");
    assert.equal(git(box.work, "show", "origin/main:CHANGELOG.md"), changelogBefore, "and no entry was placed");

    // A number BELOW the base's is refused for the same reason: a landing never writes downward.
    const down = applyTakeover({ root: box.work, baseRef: "origin/main", remote: "origin", version: "1.0.9", entries: [] });
    assert.equal(down.ok, false);
    assert.match(down.error, /below origin\/main's 1\.1\.0/);
  } finally {
    rmSync(box.dir, { recursive: true, force: true });
  }
});

test("the plan refuses rather than guess when the record's number is spent and its level did not survive", () => {
  const text = CHANGE("1.0.0", "a release");
  const spent = takeoverPlan({ tipVersion: "1.2.0", tipText: text, record: { version: "1.1.0" }, level: null, baseVersion: "1.2.0" });
  assert.equal(spent.action, "refuse");
  assert.match(spent.why, /1\.1\.0 is not above origin\/main's 1\.2\.0/);
  assert.match(spent.why, /no level survives/);
  // The same record WITH its level renumbers instead: the number the landing writes is decided from the base.
  const renumbered = takeoverPlan({ tipVersion: "1.2.0", tipText: text, record: { version: "1.1.0", level: "minor" }, level: null, baseVersion: "1.2.0" });
  assert.equal(renumbered.action, "write");
  assert.equal(renumbered.version, "1.3.0");
  assert.match(renumbered.why, /no longer writable/);
});

test("a section without the tree declaring its number is a write, never a no-op", () => {
  const claimed = CHANGE("1.3.0", "the release the file claims but the tree never wrote");
  const plan = takeoverPlan({ tipVersion: "1.2.0", tipText: claimed, record: { version: "1.3.0", level: "minor", entries: [] }, level: "minor", baseVersion: "1.2.0" });
  assert.equal(plan.action, "write", "the number the file claims was never written into the tree");
  assert.equal(plan.version, "1.3.0");
  assert.match(plan.why, /declares 1\.2\.0/);
  // And a tree that declares a number ABOVE the one resolved is a refusal, not a downward write.
  const down = takeoverPlan({ tipVersion: "1.4.0", tipText: claimed, record: { version: "1.3.0", level: "minor" }, level: "minor", baseVersion: "1.2.0" });
  assert.equal(down.action, "refuse");
  assert.match(down.why, /below its own tree's/);
});

test("the moved-base delta is the two files the landing writes, and nothing else", () => {
  assert.equal(landingOwnedDelta(["M\tCHANGELOG.md"]), true);
  assert.equal(landingOwnedDelta(["M\tpackage.json"]), true);
  assert.equal(landingOwnedDelta(["M\tpackage.json", "M\tCHANGELOG.md"]), true);
  assert.equal(landingOwnedDelta(["M\tlib/assistant.js"]), false);
  assert.equal(landingOwnedDelta(["M\tpackage.json", "D\tlib/assistant.js"]), false);
  assert.equal(landingOwnedDelta([]), false);
  // The narrower question the render asks is unchanged.
  assert.equal(changelogOnlyDelta(["M\tCHANGELOG.md", "M\tpackage.json"]), false);
});

// BUG #9 (queue row 1596): THE PROOF CANNOT BE COMPARED WITH `mergeCommit^1` ON A MOVED BASE. A rebase merge
// re-creates every branch commit on the base, so the merged commit's first parent is the PREVIOUS REPLAYED COMMIT -
// on a branch of more than one commit, `merge-tree` of it and the tip counts the branch's earlier work twice and
// exits 1. Neither the tip nor that parent can match, and the version, render and tag steps never ran. This pins the
// resolved proof on a real repository: the base the merge used answers, and a merge that really dropped a path still
// refuses, by name.
test("a moved base is resolved rather than assumed: the merge commit's first parent is a replayed commit, and the proof still holds", { timeout: 120_000 }, () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-1596-moved-"));
  const bare = path.join(dir, "origin.git");
  const work = path.join(dir, "work");
  mkdirSync(work, { recursive: true });
  try {
    git(dir, "init", "-q", "--bare", "-b", "main", bare);
    git(dir, "init", "-q", "-b", "main", work);
    git(work, "config", "core.autocrlf", "false");
    git(work, "remote", "add", "origin", bare.replace(/\\/g, "/"));
    writeFileSync(path.join(work, "package.json"), PKG("1.0.0"));
    writeFileSync(path.join(work, "CHANGELOG.md"), CHANGE("1.0.0", "the release before this landing"));
    writeFileSync(path.join(work, "NOTES.md"), "one\n");
    mkdirSync(path.join(work, "docs", "reports"), { recursive: true });
    writeFileSync(path.join(work, PAGE), page("1.0.0"));
    mkdirSync(path.join(work, "tools"), { recursive: true });
    writeFileSync(path.join(work, "tools", "the-lander.mjs"), "export const version = 1;\n");
    git(work, "add", "-A");
    git(work, "commit", "-q", "-m", "feat: the base this branch is cut from");
    git(work, "push", "-q", "-u", "origin", "main");
    const fork = git(work, "rev-parse", "HEAD");

    // TWO commits above the base, both appending to one file: the merge re-creates both, so the first parent of the
    // merge commit is the first REPLAYED commit and the whole-delta three-way merge double-counts it.
    git(work, "checkout", "-q", "-b", "feature");
    appendFileSync(path.join(work, "NOTES.md"), "two\n");
    git(work, "commit", "-q", "-am", "feat: the first note this landing carries");
    appendFileSync(path.join(work, "NOTES.md"), "three\n");
    git(work, "commit", "-q", "-am", "feat: the second note it carries");
    git(work, "push", "-q", "origin", "feature");
    const tip = git(work, "rev-parse", "feature");

    // THE BASE MOVES between the alignment and the merge, and it touches the report page and the lander's own tool -
    // the shape the 3.60.0 landing hit at ac0a0ca3.
    git(work, "checkout", "-q", "main");
    writeFileSync(path.join(work, PAGE), page("1.0.1"));
    writeFileSync(path.join(work, "tools", "the-lander.mjs"), "export const version = 2;\n");
    writeFileSync(path.join(work, "package.json"), PKG("1.0.1"));
    git(work, "add", "-A");
    git(work, "commit", "-q", "-m", "docs: the sibling landing that reached main before the merge");
    git(work, "push", "-q", "origin", "main");

    // THE MERGE, the way a rebase merge makes it: every branch commit re-created on the moved base.
    git(work, "checkout", "-q", "feature");
    git(work, "rebase", "-q", "--onto", "origin/main", fork);
    const merged = git(work, "rev-parse", "HEAD");
    const mergedTree = git(work, "rev-parse", `${merged}^{tree}`);
    const firstParent = git(work, "rev-parse", `${merged}^1`);
    assert.notEqual(firstParent, git(work, "rev-parse", "origin/main"), "the merge commit's first parent is a replayed commit, not the base");
    assert.notEqual(mergedTree, git(work, "rev-parse", `${tip}^{tree}`), "and the merged tree is not the tip's: the base moved");

    // THE DEFECT, MEASURED: the comparison the proof used to make cannot produce a tree here at all.
    assert.equal(tryGit(work, "merge-tree", "--write-tree", "--no-messages", firstParent, tip), null, "merge-tree of the first parent and the tip conflicts");

    // THE FIX: the base the merge used is resolved and the merged tree is proved against it.
    const resolved = resolveMovedBase({ root: work, baseRef: "origin/main", tipCommit: tip, mergedCommit: merged, mergedTree });
    assert.equal(resolved.ok, true, resolved.why);
    assert.equal(resolved.how, "merge");
    assert.equal(resolved.base, git(work, "rev-parse", "origin/main"), "the base that produced the merge is the one that answers");
    assert.match(resolved.why, /every branch change is present/);

    // THE REFUSAL IS NOT LOOSENED: a merge that really dropped the branch's notes still stops, naming the file.
    const baseTree = git(work, "rev-parse", "origin/main^{tree}");
    const dropped = git(work, "commit-tree", baseTree, "-p", git(work, "rev-parse", "origin/main"), "-m", "a merge that dropped the branch's own file");
    const refused = resolveMovedBase({ root: work, baseRef: "origin/main", tipCommit: tip, mergedCommit: dropped, mergedTree: baseTree });
    assert.equal(refused.ok, false);
    assert.equal(refused.how, "delta");
    assert.deepEqual(refused.dropped, ["NOTES.md"]);
    assert.match(refused.why, /dropped or changed NOTES\.md/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
