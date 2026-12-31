// THE TWO-LANDING COLLISION, ON TWO REAL BRANCHES, IN A REAL REPOSITORY (queue row 1577).
//
// The defect this file is about was measured, not imagined: every branch wrote the same number into package.json and
// the same place in CHANGELOG.md, so two landings conflicted by construction - three forced rebases in two hours,
// PR #1651 sat CONFLICTING for forty minutes, and v3.48.0 was force-moved off a commit because two lanes took the
// same number. The fix is that the LANDER owns both files and takes them from the target; this file proves it with
// the shape that used to fail:
//
//   1. two branches, each with its own bump and its own changelog entry, landed one after the other - no manual
//      rebase, one version number at the tip, both entries present exactly once. The conflict is MEASURED first,
//      on the unaligned tips, so the proof is that the mechanism removes a real conflict rather than that two
//      easy merges happened to work;
//   2. a branch that did not bump at all lands fine and still gets its entry, at the level its commits read as;
//   3. two entries with the SAME heading text stay two entries.
//
// The stand-in host is a REAL rebase, not a push: it replays the branch's own commits onto main in a throwaway
// worktree, exactly the way GitHub's rebase merge does, and answers the way GitHub does when the replay conflicts.
// A stand-in that pushed the branch tip would make every one of these cases pass without the fix.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { GIT_TEST_ENV, GIT_TEST_ID, ROOT, configureRepo, git } from "../tools/panel-testkit.mjs";

const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);
const TOOLS = [
  "land.mjs",
  "land-pr.mjs",
  "land-pr-command.mjs",
  "changelog.mjs",
  "changelog-scope.mjs",
  "changelog-scope.json",
  "release-history.mjs",
  "release-tag.mjs",
  "verify-version-tags.mjs",
  "version-number.mjs",
  "version.mjs",
  "report-landing-version.mjs",
  "verify-landing.mjs",
  // The box stamp verify-landing.mjs imports for the sweep's box judgment (queue row 1698): a fixture without it
  // dies at module resolution before the landing can refuse anything.
  "landing-scratch-owner.mjs",
  // The lander's own-scratch inventory (queue row 1760): verify-landing.mjs and land-pr.mjs both
  // import it, and a fixture without it dies at module resolution before the landing can do anything.
  "landing-own-scratch.mjs",
  "land-version.mjs",
];
const BUILD_TIMEOUT_MS = 60_000;
const RUN_TIMEOUT_MS = 240_000;
const TEST_TIMEOUT_MS = 420_000;

const gitAsync = (cwd, args, env = GIT_TEST_ENV) =>
  new Promise((resolve, reject) => {
    const child = spawn("git", [...GIT_TEST_ID, ...args], { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill(), BUILD_TIMEOUT_MS);
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      if (status !== 0) reject(new Error(`git ${args.join(" ")} in ${cwd} failed (${status}): ${err.trim()}`));
      else resolve(out.split(CR).join("").trim());
    });
  });

function runTool(cwd, argv, { env = {}, timeout = RUN_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, argv, {
      cwd,
      env: { ...process.env, ...GIT_TEST_ENV, GIT_TERMINAL_PROMPT: "0", ...env },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeout);
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ status: 1, stdout: out, stderr: `${err}${e.message}` });
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status: timedOut ? -1 : status == null ? 1 : status, stdout: out, stderr: err, timedOut });
    });
  });
}

// THE STAND-IN HOST THAT REALLY REBASES. `pr view` answers from the state file; `pr merge` fetches nothing, replays
// the branch's own commits onto main in a detached worktree (git rebase --onto, which is what GitHub's rebase merge
// is), pushes the result to the bare origin, and answers with GitHub's own sentence when the replay conflicts.
const FAKE_GH = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
const argv = process.argv.slice(2);
const state = JSON.parse(readFileSync(process.env.LAND_PR_FAKE, "utf8"));
appendFileSync(state.log, argv.join(" ") + "\\n");
const gitOut = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
if (argv[0] === "pr" && argv[1] === "view") {
  // THE HOST REPORTS THE HEAD IT HAS NOW (queue row 1601, bug #15). The lander aligns the branch - rewriting its
  // commits - and pushes it BEFORE the receipt proves the content, and GitHub's record carries the new head from that
  // push. A stand-in that kept the pre-alignment sha made the receipt rebase a tip that is not the one being merged,
  // which went red over a conflict the real merge does not have; that red used to be reported and merged over, and it
  // is now an unconditional refusal, so the stand-in has to answer the way the host does.
  const head = gitOut(state.merge.bare, "rev-parse", "refs/heads/" + state.merge.branch);
  console.log(JSON.stringify({ ...state.view, headRefOid: head }));
  process.exit(0);
}
if (argv[0] === "pr" && argv[1] === "merge") {
  const { bare, work, branch, dir } = state.merge;
  const tip = gitOut(bare, "rev-parse", "refs/heads/" + branch);
  const mainTip = gitOut(work, "rev-parse", "origin/main");
  const base = gitOut(work, "merge-base", mainTip, tip);
  const box = path.join(dir, "rebase-" + Date.now());
  gitOut(work, "worktree", "add", "--detach", box, tip);
  let merged = null;
  try {
    execFileSync("git", ["-C", box, "rebase", "--onto", mainTip, base], { stdio: ["ignore", "pipe", "pipe"] });
    merged = gitOut(box, "rev-parse", "HEAD");
  } catch (e) {
    const said = String((e.stderr || "") + (e.stdout || ""));
    console.error("GraphQL: Pull request is not mergeable: " + (said.includes("CONFLICT") ? "CONFLICTING" : "the rebase was refused") + " (mergePullRequest)");
    try { execFileSync("git", ["-C", box, "rebase", "--abort"], { stdio: "ignore" }); } catch {}
    try { gitOut(work, "worktree", "remove", "--force", box); } catch {}
    process.exit(1);
  }
  try { gitOut(work, "worktree", "remove", "--force", box); } catch {}
  execFileSync("git", ["-C", work, "push", "-q", "--force", bare, merged + ":refs/heads/main"], { stdio: "ignore" });
  const next = { ...state, view: { ...state.view, state: "MERGED", mergeCommit: { oid: merged } } };
  writeFileSync(process.env.LAND_PR_FAKE, JSON.stringify(next, null, 2));
  console.log("merged " + merged);
  process.exit(0);
}
console.error("fake gh: unsupported " + argv.join(" "));
process.exit(2);
`;

function copyTools(dest) {
  mkdirSync(path.join(dest, "tools"), { recursive: true });
  mkdirSync(path.join(dest, "lib"), { recursive: true });
  for (const f of TOOLS) writeFileSync(path.join(dest, "tools", f), readFileSync(path.join(ROOT, "tools", f), "utf8").split(CR + LF).join("\n"), "utf8");
  writeFileSync(path.join(dest, "lib", "landing-receipt.js"), readFileSync(path.join(ROOT, "lib", "landing-receipt.js"), "utf8").split(CR + LF).join("\n"), "utf8");
  // THE FOURTH IMPORT (row 1720, found red here on 2026-12-31): land-pr.mjs imports `lib/spawn-target.js` to find the
  // tree that owns a branch, and this fixture copied only the receipt.
  writeFileSync(path.join(dest, "lib", "spawn-target.js"), readFileSync(path.join(ROOT, "lib", "spawn-target.js"), "utf8").split(CR + LF).join("\n"), "utf8");
}

const PKG = (version) => `{\n  "name": "sandbox",\n  "version": "${version}",\n  "private": true,\n  "scripts": {\n    "land:pr": "node tools/land-pr-command.mjs"\n  }\n}\n`;

// One repository, cut to the shape the defect needs: main carries a rendered changelog and one release, and each
// branch is a feature commit plus its own changelog entry plus (when it bumps) its own version commit.
async function buildFixture(branches) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-land-collide-"));
  const bare = path.join(dir, "origin.git");
  const work = path.join(dir, "work");
  const linked = path.join(dir, "linked");
  mkdirSync(work, { recursive: true });
  await gitAsync(dir, ["init", "-q", "--bare", "-b", "main", bare]);
  await gitAsync(dir, ["init", "-q", "-b", "main", work]);
  configureRepo(work);
  await gitAsync(work, ["config", "core.autocrlf", "false"]);
  await gitAsync(work, ["remote", "add", "origin", bare.replace(/\\/g, "/")]);
  await gitAsync(work, ["remote", "add", "github", "git@github.com:JTest/sandbox.git"]);
  copyTools(work);
  writeFileSync(path.join(work, "package.json"), PKG("1.0.0"), "utf8");
  writeFileSync(path.join(work, "CHANGELOG.md"), "# Changelog\n", "utf8");
  writeFileSync(path.join(work, "app.txt"), "the first capability\n", "utf8");
  await gitAsync(work, ["add", "-A"]);
  await gitAsync(work, ["commit", "-q", "-m", "feat: the first capability, so a release has something to name"]);
  // A rendered seed, because the landing's forward render keeps the sections the file already carries: a file with
  // no section at all is re-rendered whole, which would replace the entry the landing places.
  const render = await runTool(work, [path.join(work, "tools", "changelog.mjs")]);
  assert.equal(render.status, 0, `${render.stdout}${render.stderr}`);
  await gitAsync(work, ["add", "-A"]);
  await gitAsync(work, ["commit", "-q", "-m", "docs: render the changelog - 1 releases"]);
  await gitAsync(work, ["push", "-q", "-u", "origin", "main"]);

  const tips = {};
  for (const b of branches) {
    await gitAsync(work, ["checkout", "-q", "-b", b.name, "main"]);
    writeFileSync(path.join(work, `${b.name}.txt`), `${b.body}\n`, "utf8");
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", `feat(${b.name}): ${b.body}`]);
    if (b.entry) {
      const text = readFileSync(path.join(work, "CHANGELOG.md"), "utf8").split(CR).join("");
      const at = text.indexOf("\n## v1.0.0");
      writeFileSync(path.join(work, "CHANGELOG.md"), `${text.slice(0, at)}\n${b.entry}\n${text.slice(at + 1)}`, "utf8");
      await gitAsync(work, ["add", "-A"]);
      await gitAsync(work, ["commit", "-q", "-m", `docs: the entry ${b.name} brings`]);
    }
    if (b.version) {
      writeFileSync(path.join(work, "package.json"), PKG(b.version), "utf8");
      await gitAsync(work, ["commit", "-q", "-am", `chore: ${b.version} - the version this landing carries`]);
    }
    await gitAsync(work, ["push", "-q", "origin", b.name]);
    tips[b.name] = await gitAsync(work, ["rev-parse", b.name]);
  }
  await gitAsync(work, ["checkout", "-q", "main"]);
  await gitAsync(work, ["worktree", "add", "-q", "--detach", linked, "main"]);

  const stateDir = path.join(dir, "state");
  const log = path.join(dir, "gh.log");
  const stateFile = path.join(dir, "gh.json");
  writeFileSync(log, "", "utf8");
  writeFileSync(path.join(dir, "fake-gh.mjs"), FAKE_GH.trimStart(), "utf8");
  const view = { number: 7, url: "https://github.com/JTest/sandbox/pull/7", baseRefName: "main", headRefName: branches[0].name, headRefOid: tips[branches[0].name], mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", state: "OPEN", mergeCommit: null };
  writeFileSync(stateFile, JSON.stringify({ view, merge: { dir, work, bare, branch: branches[0].name }, log }, null, 2), "utf8");

  return {
    dir,
    work,
    linked,
    bare,
    stateDir,
    stateFile,
    log,
    tips,
    // The pull request this run lands: the state file is the host's whole answer, so a second PR is the same file
    // with another head branch and state.
    async account(pr) {
      await gitAsync(work, ["checkout", "-q", "main"]);
      const head = await gitAsync(work, ["rev-parse", `origin/${pr.branch}`]);
      writeFileSync(
        stateFile,
        JSON.stringify(
          { view: { ...view, headRefName: pr.branch, headRefOid: head, state: "OPEN", mergeCommit: null }, merge: { dir, work, bare, branch: pr.branch }, log },
          null,
          2,
        ),
        "utf8",
      );
      await gitAsync(linked, ["checkout", "-q", pr.branch]);
    },
    run: (...args) => runTool(linked, [path.join(linked, "tools", "land-pr.mjs"), ...args.flat()], { env: { LAND_PR_FAKE: stateFile, WAG_STATE_DIR: stateDir } }),
    done: () => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          rmSync(dir, { recursive: true, force: true });
          return;
        } catch {
          if (attempt === 4) return;
        }
      }
    },
  };
}

const changelog = (box) => readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8");
const occurrences = (text, needle) => text.split(needle).length - 1;
const sectionHeadings = (text) => [...text.matchAll(/^## (v\d+\.\d+\.\d+)/gm)].map((m) => m[1]);

// THE MEASUREMENT, NOT A CLAIM: two branches whose changelog entry and package.json disagree do conflict when
// merged, and that is the state the landing has to remove.
function conflicts(box, left, right) {
  try {
    execFileSync("git", [...GIT_TEST_ID, "-C", box.work, "merge-tree", "--write-tree", left, right], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: GIT_TEST_ENV,
    });
    return "";
  } catch (e) {
    return `${e.stdout || ""}${e.stderr || ""}`;
  }
}

test(
  "two branches that each bumped and each wrote an entry land one after the other, with no rebase and both entries",
  { timeout: TEST_TIMEOUT_MS },
  async () => {
    const A = "feature-a";
    const B = "feature-b";
    const box = await buildFixture([
      { name: A, version: "1.1.0", body: "branch A adds its capability", entry: "## v1.1.0 - 2026-12-20 \u00b7 1 commit\n\n### Added\n\n- the capability branch A adds, in its own words (row 1577)" },
      { name: B, version: "1.2.0", body: "branch B adds its capability", entry: "## v1.2.0 - 2026-12-21 \u00b7 1 commit\n\n### Added\n\n- the capability branch B adds, in its own words (row 1577)" },
    ]);
    try {
      // THE DEFECT, MEASURED ON THE BRANCHES AS THEY STAND: both files conflict.
      const before = await conflicts(box, A, B);
      assert.match(before, /CONFLICT/, `the two branches must really conflict before the fix: ${before}`);
      assert.match(before, /package\.json/, before);
      assert.match(before, /CHANGELOG\.md/, before);

      // ---- landing one
      await box.account({ branch: A });
      const one = await box.run(["7", "--gh-script", path.join(box.dir, "fake-gh.mjs")]);
      const oneText = `${one.stdout}${one.stderr}`;
      assert.equal(one.status, 0, oneText);
      assert.match(oneText, /land-pr: merged - PR #7 is MERGED at [0-9a-f]{7} \(merge commit [0-9a-f]{40}\)/, oneText);
      assert.match(oneText, /land-pr: step the version and the changelog entry: done - wrote 1\.1\.0 into package\.json; 1 entry placed in CHANGELOG\.md under v1\.1\.0; v1\.1\.0 is tagged at [0-9a-f]{7}/, oneText);
      assert.match(oneText, /land-pr: step the changelog check: done - CHANGELOG\.md is current/, oneText);

      assert.equal(JSON.parse(git(box.work, ["show", "main:package.json"])).version, "1.1.0");
      assert.equal(JSON.parse(git(box.work, ["show", "v1.1.0^{commit}:package.json"])).version, "1.1.0", "the tag anchors the commit that declared it");
      assert.match(changelog(box), /- the capability branch A adds, in its own words \(row 1577\)/);

      // ---- landing two, from a branch cut before the first ever landed, and never rebased by hand
      await box.account({ branch: B });
      const two = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
      const twoText = `${two.stdout}${two.stderr}`;
      assert.equal(two.status, 0, twoText);
      assert.match(twoText, /land-pr: the branch's package\.json version line and CHANGELOG\.md are taken from origin\/main \(1\.1\.0\)/, twoText);
      assert.match(twoText, /land-pr: step the version and the changelog entry: done - wrote 1\.2\.0 into package\.json; 1 entry placed in CHANGELOG\.md under v1\.2\.0; v1\.2\.0 is tagged at [0-9a-f]{7}/, twoText);
      // THE LANDING NEEDED NO REBASE, read off the LANDING's own lines: two of the lander's lines name a rebase as the
      // thing the landing was proved AGAINST - the receipt's proof line ("0/0 touched tests pass on the rebase of the
      // branch onto <base>") and the lineage proof ("...is not in <sha>'s ancestry, which is what a rebase or a squash
      // leaves"). Row 1698 added the second one, so both are excluded BY PREFIX and nothing else is: a lander that
      // says it rebased, or that its branch is not mergeable, on any other line still fails here.
      const landedLines = twoText.replace(/^(?:landing-receipt:|land-pr: the merge carries this branch).*$/gm, "");
      assert.doesNotMatch(landedLines, /CONFLICT|not mergeable|rebase/i, twoText);

      // ONE NUMBER AT THE TIP, in both places that carry it.
      assert.equal(JSON.parse(git(box.work, ["show", "main:package.json"])).version, "1.2.0");
      assert.equal(JSON.parse(readFileSync(path.join(box.work, "package.json"), "utf8")).version, "1.2.0");

      // BOTH ENTRIES, EXACTLY ONCE EACH, under the two numbers the landings took.
      const text = changelog(box);
      assert.equal(occurrences(text, "- the capability branch A adds, in its own words (row 1577)"), 1, text);
      assert.equal(occurrences(text, "- the capability branch B adds, in its own words (row 1577)"), 1, text);
      assert.deepEqual(sectionHeadings(text).slice(0, 3), ["v1.2.0", "v1.1.0", "v1.0.0"], text);

      // Every release is anchored at the commit that first declared it, and neither branch's own bump or entry
      // commit reached main as a commit of its own.
      for (const version of ["v1.1.0", "v1.2.0"]) {
        const tag = git(box.work, ["rev-parse", `${version}^{commit}`]);
        assert.equal(JSON.parse(git(box.work, ["show", `${tag}:package.json`])).version, version.slice(1), `${version} names the commit that declares it`);
        assert.notEqual(JSON.parse(git(box.work, ["show", `${tag}^:package.json`])).version, version.slice(1), `${version} is the commit that FIRST declared its number`);
      }
      assert.doesNotMatch(git(box.work, ["log", "--format=%s", "main"]), /docs: the entry feature-/, "the branch's entry commit carries nothing the landing does not own");

      // The renders agree with the file they wrote, which is the gate every landing owes.
      const check = await runTool(box.work, [path.join(box.work, "tools", "changelog.mjs"), "--check"]);
      assert.equal(check.status, 0, `${check.stdout}${check.stderr}`);
    } finally {
      box.done();
    }
  },
);

test(
  "a branch that did not bump lands fine and still gets its entry, at the level its commits read as",
  { timeout: TEST_TIMEOUT_MS },
  async () => {
    const box = await buildFixture([
      { name: "feature-c", version: null, body: "branch C adds a capability without a number", entry: "## Unreleased - 2026-12-20 \u00b7 1 commit\n\n### Added\n\n- the capability branch C adds, with no number of its own (row 1577)" },
    ]);
    try {
      await box.account({ branch: "feature-c" });
      const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
      const text = `${r.stdout}${r.stderr}`;
      assert.equal(r.status, 0, text);
      // The level is read from the commits, which is what tools/version.mjs suggest says for a feat:.
      assert.match(text, /land-pr: the landing carries 1\.1\.0 at the minor the branch judged \(the branch's commits\)/, text);
      assert.match(text, /land-pr: step the version and the changelog entry: done - wrote 1\.1\.0 into package\.json; 1 entry placed in CHANGELOG\.md under v1\.1\.0/, text);
      assert.equal(JSON.parse(git(box.work, ["show", "main:package.json"])).version, "1.1.0");
      const text2 = changelog(box);
      assert.equal(occurrences(text2, "- the capability branch C adds, with no number of its own (row 1577)"), 1, text2);
      assert.match(text2, /## v1\.1\.0 /);
      assert.doesNotMatch(text2, /^## Unreleased/m, "the draft heading is the lander's number, not the branch's draft");
    } finally {
      box.done();
    }
  },
);

test(
  "two landings whose entries carry the same heading text land as two entries, not one",
  { timeout: TEST_TIMEOUT_MS },
  async () => {
    const same = "## v1.9.9 - 2026-12-22 \u00b7 1 commit\n\n### Added\n\n- the same words, written twice by two lanes (row 1577)";
    const box = await buildFixture([
      { name: "feature-d", version: "1.1.0", body: "branch D adds its capability", entry: same },
      { name: "feature-e", version: "1.2.0", body: "branch E adds its capability", entry: same },
    ]);
    try {
      await box.account({ branch: "feature-d" });
      const one = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
      assert.equal(one.status, 0, `${one.stdout}${one.stderr}`);

      await box.account({ branch: "feature-e" });
      const two = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
      const text = `${two.stdout}${two.stderr}`;
      assert.equal(two.status, 0, text);

      const file = changelog(box);
      assert.equal(occurrences(file, "- the same words, written twice by two lanes (row 1577)"), 2, file);
      const headings = sectionHeadings(file);
      assert.deepEqual(headings.slice(0, 3), ["v1.2.0", "v1.1.0", "v1.0.0"], file);
      // The same words, under each landing's own number, twice - and the branch's draft heading is nowhere.
      assert.doesNotMatch(file, /v1\.9\.9/);
    } finally {
      box.done();
    }
  },
);
