#!/usr/bin/env node
// tools/land-one.mjs - ONE command for a whole landing, and nothing else: fetch the base, fast-forward or cut from
// it, cherry-pick the named commits (or merge the branch when it already contains the base), raise the version
// above the base, tag, push branch and tag in ONE push, open one PR, run land:pr, and read the PR back as MERGED
// with every touched file present on the base.
//
// WHY: a landing brief is ten hand commands, and the measured cost of getting them by hand is the defect. One run
// merged a row in 21 minutes when the brief was mechanical and tests were forbidden; two earlier runs spent 59
// minutes each and pushed nothing - one burned its context in sleep 150/180/240 loops chasing a runaway test, the
// other patched one verify script seven times and re-ran it after every patch. A rule in a document is not a
// pipeline. This is the pipeline, and the rules that made those runs expensive are enforced here rather than
// remembered:
//
//   - NOTHING ELSE. No test command, no edit to a report, no wait longer than ten seconds. If a test is
//     wanted, the row that owns the change runs it; a landing that also tests is a landing that can stall.
//   - ONE PUSH. The branch and its release tag leave in a single --atomic push, so a taken number refuses both
//     refs together instead of leaving a branch on the remote with no anchor.
//   - ONE PR. An existing pull request for the branch is reused, never duplicated.
//   - THE REFUSALS COME FIRST. A dirty tree, a tree on another branch, or a commit the branch does not carry is
//     refused before anything is fetched into a decision, so a failed landing has moved nothing.
//   - TEN STEPS, NUMBERED. Every step prints as `step <n>/10 <name>`, and a failure prints the step it failed on
//     and exits non-zero, so the reader of a transcript knows where it stopped without reading the log.
//
//   node tools/land-one.mjs [<branch>] [--cherry-pick <sha>] [--level <patch|minor|major>] [--base main]
//   node tools/land-one.mjs --dry-run [<branch>]
//
// The decisions are one pure function (landOnePlan), so every refusal is pinned by test/land-one.test.js without
// building a repository for each one; the real half of that test drives a throwaway origin and a stand-in gh.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { repoRoot } from "./release-history.mjs";

const LEVELS = ["patch", "minor", "major"];
const BUMP_SUBJECT = /^chore: [0-9]+\.[0-9]+\.[0-9]+ - the version this landing carries$/;

// The ten steps, in the order they run. The number a failure names is an index into this list plus one, so the
// list and the transcript can never disagree about what step 5 was.
export const STEPS = [
  "refuse a tree that is not clean",
  "fetch the base",
  "fast-forward or cut from the base",
  "cherry-pick the named commits",
  "raise the version above the base",
  "anchor the release tag at HEAD",
  "push the branch and the tag in one push",
  "open one pull request",
  "land the pull request (land:pr)",
  "read the PR back as MERGED and every touched file on the base",
];

export function stepText(base = "main", remote = "origin") {
  return [
    `refuse a tree that is not clean`,
    `fetch ${remote}/${base}`,
    `fast-forward or cut from ${remote}/${base}`,
    `cherry-pick the named commits`,
    `raise the version above ${remote}/${base}`,
    `anchor v<version> at HEAD`,
    `push the branch and the tag in one push`,
    `open one pull request`,
    `land the pull request (land:pr)`,
    `read the PR back as MERGED and find every touched file on ${remote}/${base}`,
  ];
}

// ---------- git, quietly ----------

function run(cmd, args, { cwd, timeout = 120000 } = {}) {
  return String(
    execFileSync(cmd, args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    }) || "",
  ).trim();
}

function git(root, args, timeout = 120000) {
  return run("git", ["-C", root, ...args], { cwd: root, timeout });
}

function gitOk(root, args) {
  try {
    return git(root, args);
  } catch {
    return null;
  }
}

function gitOkBecause(root, args) {
  try {
    git(root, args);
    return { ok: true, said: "" };
  } catch (e) {
    const said = String((e.stderr || e.stdout || e.message || "").trim());
    return { ok: false, said };
  }
}

// The first line of a refusal that says something. git puts the sentence a reader needs on its own line ("error: ..."
// or "! [rejected] ..."); the progress noise above it never identifies the failure.
function said(err) {
  const text = String((err && (err.stderr || err.stdout || err.message)) || "").trim();
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.filter((l) => /^error:|^fatal:|^!|refus|conflict|reject/i.test(l)).slice(-1)[0] || lines.slice(-1)[0] || "unknown error";
}

// ---------- the pure half: what is this landing ----------

// Every input named, every refusal carrying the step it belongs to. `dirty` and `inProgress` are step 1, the branch
// and its ancestry are step 3, the picks are step 4: judged in that order, so the message a reader gets is the
// first thing that is actually wrong rather than the last thing the code happened to check.
//
// Step 1 is also its own function: the CLI must refuse a dirty tree BEFORE the fetch, when it knows nothing about
// the base yet, and a plan that needs the base's ancestry to answer would have to read the remote to say no.
export function landOnePreflight({ dirty = [], inProgress = [] } = {}) {
  if (inProgress.length) {
    return {
      action: "refuse",
      step: 1,
      why: `a ${inProgress.join(" and a ")} is in progress in this tree - finish it or abort it before a landing starts`,
    };
  }
  if (dirty.length) {
    const sample = dirty.slice(0, 5).join(";");
    return {
      action: "refuse",
      step: 1,
      why: `the tree carries ${dirty.length} tracked change${dirty.length === 1 ? "" : "s"} (${sample}) - the landing cherry-picks, bumps and tags, so nothing may be in the way when it starts`,
    };
  }
  return { action: "go", step: 1, why: "" };
}

export function landOnePlan({
  dirty = [],
  inProgress = [],
  branch = null,
  current = null,
  base = "main",
  remote = "origin",
  containsBase = false,
  ownCommits = 0,
  behind = 0,
  picks = [],
  missingPicks = [],
  level = "patch",
  mode = "run",
} = {}) {
  const preflight = landOnePreflight({ dirty, inProgress });
  if (preflight.action === "refuse") {
    return { ...preflight, route: null, landingBranch: null };
  }
  if (!current) {
    return {
      action: "refuse",
      step: 3,
      why: `this tree is on a detached HEAD, so there is no branch to land - check out ${branch} here, or run the command in its worktree`,
      route: null,
      landingBranch: null,
    };
  }
  if (current !== branch) {
    return {
      action: "refuse",
      step: 3,
      why: `this tree is on ${current}, not ${branch} - run land-one in ${branch}'s own worktree (or name ${current})`,
      route: null,
      landingBranch: null,
    };
  }
  if (missingPicks.length) {
    const sample = missingPicks.slice(0, 3).join(", ");
    return {
      action: "refuse",
      step: 4,
      why: `${sample}${missingPicks.length > 3 ? ` and ${missingPicks.length - 3} more` : ""} ${missingPicks.length === 1 ? "is not a commit" : "are not commits"} ${branch} carries - a cherry-pick has to name a commit that is on the branch`,
      route: null,
      landingBranch: null,
    };
  }
  if (picks.length && containsBase) {
    return {
      action: "refuse",
      step: 4,
      why: `${branch} already contains ${remote}/${base}, so nothing is cut from it and the named commits are already on the branch - drop --cherry-pick`,
      route: null,
      landingBranch: null,
    };
  }
  if (picks.length) {
    const landingBranch = `land/${branch}`;
    return {
      action: mode === "run" ? "run" : "dry",
      step: 3,
      route: "cut",
      landingBranch,
      why: `cut ${landingBranch} from ${remote}/${base} and cherry-pick ${picks.length} commit${picks.length === 1 ? "" : "s"}`,
    };
  }
  if (ownCommits === 0 && behind === 0) {
    return {
      action: "refuse",
      step: 3,
      why: `${branch} adds no commits on top of ${remote}/${base} - there is nothing to land`,
      route: null,
      landingBranch: null,
    };
  }
  if (ownCommits === 0) {
    return {
      action: mode === "run" ? "run" : "dry",
      step: 3,
      route: "ff",
      landingBranch: branch,
      why: `fast-forward ${branch} the ${behind} commit${behind === 1 ? "" : "s"} to ${remote}/${base}`,
    };
  }
  if (containsBase) {
    return {
      action: mode === "run" ? "run" : "dry",
      step: 3,
      route: "merge",
      landingBranch: branch,
      why: `${branch} already contains ${remote}/${base}; ${ownCommits} commit${ownCommits === 1 ? "" : "s"} to land`,
    };
  }
  return {
    action: "refuse",
    step: 3,
    why:
      `${branch} does not contain ${remote}/${base} and carries ${ownCommits} commit${ownCommits === 1 ? "" : "s"} of its own - ` +
      `merge ${remote}/${base} into it and run again, or name the commits to keep and let this command cut a branch from ` +
      `${remote}/${base} and cherry-pick them (--cherry-pick <sha>)`,
    route: null,
    landingBranch: null,
  };
}

// The version numbers, from one file read each side: the branch's HEAD and the base ref. Kept here rather than
// imported from version.mjs, whose values are read at module load from the CURRENT directory - the landing asks
// about two refs of one repository, which that module has no shape for.
export function versionFrom(text) {
  const m = /^[ \t{]*"version"[ \t]*:[ \t]*"([^"]+)"/m.exec(String(text || ""));
  return m ? m[1] : null;
}

// ---------- the CLI ----------

export function parseArgs(argv) {
  const opt = {
    branch: null,
    base: "main",
    remote: "origin",
    level: "patch",
    picks: [],
    as: null,
    squash: false,
    dry: false,
    gh: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--dry-run" || a === "--check") opt.dry = true;
    else if (a === "--squash") opt.squash = true;
    else if (a === "--base") opt.base = String(argv[(i += 1)] || "");
    else if (a === "--remote") opt.remote = String(argv[(i += 1)] || "");
    else if (a === "--as") opt.as = String(argv[(i += 1)] || "");
    else if (a === "--level") opt.level = String(argv[(i += 1)] || "").toLowerCase();
    else if (a === "--cherry-pick") {
      const value = String(argv[(i += 1)] || "");
      opt.picks.push(...value.split(",").map((s) => s.trim()).filter(Boolean));
    } else if (a === "--gh-script") opt.gh = String(argv[(i += 1)] || "");
    else if (a === "--help" || a === "-h") opt.help = true;
    else if (a.startsWith("-")) throw new Error(`unknown argument: ${a}`);
    else if (opt.branch) throw new Error(`one branch at a time: already given ${opt.branch}, got ${a}`);
    else opt.branch = a;
  }
  if (!LEVELS.includes(opt.level)) throw new Error(`--level must be ${LEVELS.join(" | ")} (got ${JSON.stringify(opt.level)})`);
  if (!opt.base) throw new Error("--base needs a branch name");
  if (!opt.remote) throw new Error("--remote needs a remote name");
  return opt;
}

const USAGE = [
  "node tools/land-one.mjs [<branch>] [--cherry-pick <sha>[,<sha>]] [--level patch|minor|major]",
  "                        [--base main] [--remote origin] [--as <landing-branch>] [--squash] [--dry-run]",
  "  one command for a whole landing: fetch the base, fast-forward or cut from it, cherry-pick the named commits",
  "  (or merge the branch when it already contains the base), bump, tag, push the branch and the tag in one push,",
  "  open one PR, run land:pr, and read the PR back as MERGED with every touched file on the base.",
  "  <branch>        the branch to land; default the one this tree is on",
  "  --cherry-pick   a commit to carry onto a branch cut from the base (repeatable, or comma separated)",
  "  --as            the landing branch to cut (default land/<branch>)",
  "  --level         the bump the change earns (default patch; the judgement is the landing agent's)",
  "  --dry-run       judge and print the ten steps, write nothing (--check is the same)",
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function stepLine(n, text) {
  console.log(`land-one: step ${n}/10  ${text}`);
}

function fail(n, why) {
  console.error(`land-one: FAILED at step ${n}/10 ${STEPS[n - 1]} - ${why}`);
  return 1;
}

function ghRunner(opt) {
  if (!opt.gh) return (args) => run("gh", args, { cwd: process.cwd() });
  return (args) => run(process.execPath, [opt.gh, ...args], { cwd: process.cwd(), timeout: 120000 });
}

// Whether a rebase/cherry-pick/merge is half-done in this tree. A landing that starts on top of one commits the
// previous run's conflict resolution under a new version number.
function inProgress(root) {
  const found = [];
  for (const name of ["CHERRY_PICK_HEAD", "MERGE_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"]) {
    const where = gitOk(root, ["rev-parse", "--git-path", name]);
    if (where && existsSync(path.resolve(root, where))) found.push(name === "MERGE_HEAD" ? "merge" : name === "CHERRY_PICK_HEAD" ? "cherry-pick" : name === "REVERT_HEAD" ? "revert" : "rebase");
  }
  return found;
}

function pkgVersion(root, ref = null) {
  try {
    if (ref) return versionFrom(git(root, ["show", `${ref}:package.json`]));
    return versionFrom(readFileSync(path.join(root, "package.json"), "utf8"));
  } catch {
    return null;
  }
}

// The pull request the branch already has, or null. `gh pr view <branch>` is the read that answers it: a branch with
// no pull request exits non-zero, which is the answer this wants rather than an error.
function readPr(gh, ref) {
  try {
    return JSON.parse(gh(["pr", "view", String(ref), "--json", "number,url,state,mergeCommit,mergeable,mergeStateStatus,baseRefName"]));
  } catch {
    return null;
  }
}

// The commits a reader wants in the PR's body: the branch's own, newest first, without the bump commit (whose
// subject is a version number, not a change).
function landedCommits(root, from) {
  const lines = (gitOk(root, ["log", "--no-merges", "--format=%h%x09%s", `${from}..HEAD`]) || "").split("\n").filter(Boolean);
  return lines.filter((l) => !BUMP_SUBJECT.test(l.split("\t")[1] || ""));
}

function prText(root, { branch, base, remote, from, versionFrom: before, versionTo: after }) {
  const commits = landedCommits(root, from);
  const title = (commits[0] && commits[0].split("\t")[1]) || `${branch}: the landing`;
  const body = [
    ...(commits.length ? commits.map((l) => `- ${l.split("\t")[0]} ${l.split("\t")[1]}`) : ["- no commit of its own: the branch is fast-forwarded onto the base"]),
    "",
    `Landed with node tools/land-one.mjs ${branch}: fetch ${remote}/${base}, one version ${before || "?"} -> ${after || "?"},`,
    `one tag, one atomic push, one PR, then land:pr and a read-back that the PR is MERGED with every touched file on`,
    `${base}.`,
  ].join("\n");
  return { title, body };
}

async function main(argv) {
  let opt;
  try {
    opt = parseArgs(argv);
  } catch (e) {
    console.error(`land-one: ${e.message}`);
    return 2;
  }
  if (opt.help) {
    for (const line of USAGE) console.log(line);
    return 0;
  }

  let root;
  try {
    root = repoRoot(process.cwd());
  } catch {
    console.error("land-one: not inside a git repository");
    return 2;
  }

  const remotes = (gitOk(root, ["remote"]) || "").split("\n").filter(Boolean);
  const remote = opt.remote || (remotes.includes("origin") ? "origin" : remotes[0] || null);
  if (!remote || !remotes.includes(remote)) {
    console.error(`land-one: this clone has no remote named ${remote} - a landing is a merge on a host, and there is none`);
    return 2;
  }
  const base = opt.base;
  const baseRef = `${remote}/${base}`;
  const current = gitOk(root, ["symbolic-ref", "--short", "-q", "HEAD"]);
  const branch = opt.branch || current;

  // ---- step 1: the tree has to be worth starting on ----
  stepLine(1, STEPS[0]);
  const status = (gitOk(root, ["status", "--porcelain"]) || "").split("\n").filter(Boolean);
  const dirty = status.filter((l) => !l.startsWith("??"));
  const untracked = status.length - dirty.length;
  const progress = inProgress(root);
  const planned = landOnePreflight({ dirty, inProgress: progress });
  if (planned.action === "refuse") return fail(planned.step, planned.why);
  console.log(`land-one: ${dirty.length} tracked change${dirty.length === 1 ? "" : "s"}, ${untracked} untracked file${untracked === 1 ? "" : "s"} left alone`);

  // ---- step 2: the base, read fresh ----
  stepLine(2, stepText(base, remote)[1]);
  const fetched = gitOkBecause(root, ["fetch", "--prune", remote, base]);
  if (!fetched.ok) return fail(2, `the fetch was refused - ${said(fetched.said)}`);
  const baseSha = gitOk(root, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`]);
  if (!baseSha) return fail(2, `${remote} carries no ${base} - name the base this landing lands (--base <branch>)`);
  console.log(`land-one: ${baseRef} is at ${baseSha.slice(0, 7)}`);

  // ---- step 3: the branch, and which of the three routes it earns ----
  const containsBase = gitOkBecause(root, ["merge-base", "--is-ancestor", baseRef, "HEAD"]).ok;
  const ownCommits = Number(gitOk(root, ["rev-list", "--count", `${baseRef}..HEAD`]) || 0);
  const behind = Number(gitOk(root, ["rev-list", "--count", `HEAD..${baseRef}`]) || 0);
  const missingPicks = opt.picks.filter((sha) => !gitOkBecause(root, ["merge-base", "--is-ancestor", sha, "HEAD"]).ok);
  const plan = landOnePlan({ dirty, inProgress: progress, branch, current, base, remote, containsBase, ownCommits, behind, picks: opt.picks, missingPicks, level: opt.level, mode: opt.dry ? "dry" : "run" });
  stepLine(3, stepText(base, remote)[2]);
  if (plan.action === "refuse") return fail(plan.step, plan.why);
  const landingBranch = opt.as || plan.landingBranch;
  if (opt.as && plan.route !== "cut") return fail(3, `--as names the branch a cut would make, and this route lands ${branch} as itself - drop --as`);
  console.log(`land-one: ${plan.why}`);

  const versionNowAtStart = pkgVersion(root);
  const versionAtBase = pkgVersion(root, baseRef);

  if (plan.action === "dry") {
    // The dry run is the judgement made visible: it has read the branch and the base and names what every one of the
    // ten steps would do. Nothing below this line runs, which is what makes it safe on a real tree.
    const text = stepText(base, remote);
    stepLine(4, text[3]);
    if (plan.route === "cut") console.log(`land-one: would cherry-pick ${opt.picks.join(", ")} onto ${landingBranch}`);
    else if (plan.route === "ff") console.log("land-one: nothing to cherry-pick - the branch has no commits of its own");
    else console.log("land-one: nothing to cherry-pick - the branch already contains the base");
    stepLine(5, text[4]);
    console.log(`land-one: would raise ${versionNowAtStart} above ${baseRef}'s ${versionAtBase} at level ${opt.level}`);
    stepLine(6, text[5]);
    console.log(`land-one: would anchor v<the bump> at HEAD`);
    stepLine(7, text[6]);
    console.log(`land-one: would push HEAD:refs/heads/${landingBranch} and refs/tags/v<the bump> in one --atomic push to ${remote}`);
    stepLine(8, text[7]);
    console.log(`land-one: would open one pull request ${landingBranch} -> ${base} (or reuse the one it already has)`);
    stepLine(9, text[8]);
    console.log(`land-one: would run node tools/land-pr.mjs <the PR>${opt.squash ? " --squash" : ""}`);
    stepLine(10, text[9]);
    console.log(`land-one: would read the PR back as MERGED and find every touched file on ${baseRef}`);
    console.log("land-one: dry run - nothing was written, nothing was tagged, nothing was pushed, no pull request was opened");
    return 0;
  }

  // ---- step 3, for real ----
  if (plan.route === "ff") {
    const moved = gitOkBecause(root, ["merge", "--ff-only", baseRef]);
    if (!moved.ok) return fail(3, `the fast-forward was refused - ${said(moved.said)}`);
    console.log(`land-one: ${branch} fast-forwarded to ${baseSha.slice(0, 7)}`);
  } else if (plan.route === "cut") {
    if (gitOk(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${landingBranch}`])) {
      console.log(`land-one: ${landingBranch} already exists - moving it onto ${baseRef}`);
      const moved = gitOkBecause(root, ["checkout", "-q", "-B", landingBranch, baseRef]);
      if (!moved.ok) return fail(3, `${landingBranch} could not be reset onto ${baseRef} - ${said(moved.said)}`);
    } else {
      const cut = gitOkBecause(root, ["checkout", "-q", "-b", landingBranch, baseRef]);
      if (!cut.ok) return fail(3, `${landingBranch} could not be cut from ${baseRef} - ${said(cut.said)}`);
    }
    console.log(`land-one: cut ${landingBranch} from ${baseRef} at ${baseSha.slice(0, 7)}`);
  } else {
    console.log(`land-one: ${branch} already contains ${baseRef} - nothing to fast-forward or cut`);
  }

  // ---- step 4: the picks ----
  stepLine(4, stepText(base, remote)[3]);
  if (plan.route !== "cut") {
    console.log("land-one: nothing to cherry-pick");
  } else {
    for (const sha of opt.picks) {
      const picked = gitOkBecause(root, ["cherry-pick", sha]);
      if (!picked.ok) {
        const conflicts = (gitOk(root, ["diff", "--name-only", "--diff-filter=U"]) || "").split("\n").filter(Boolean);
        gitOk(root, ["cherry-pick", "--abort"]);
        // Back to the branch the reader left: a cut that failed must not leave the tree on a half-made landing branch.
        if (plan.route === "cut") gitOk(root, ["checkout", "-q", branch]);
        return fail(4, `${sha.slice(0, 7)} did not apply cleanly${conflicts.length ? ` (${conflicts.join(", ")})` : ""} - ${said(picked.said)}; the pick was aborted and ${branch} is checked out again, so the tree is as it was`);
      }
      console.log(`land-one: picked ${gitOk(root, ["rev-parse", "--short", "HEAD"])} from ${sha.slice(0, 7)}`);
    }
  }

  // ---- step 5: the number, read against the base as it is now ----
  stepLine(5, stepText(base, remote)[4]);
  // Read AFTER the route has moved HEAD: in the cut route the tree is now the base's, so the number a bump starts
  // from is the base's own, not the branch's.
  const versionBefore = pkgVersion(root);
  const aboveBase = versionBefore && versionAtBase && compareVersions(versionBefore, versionAtBase) > 0;
  if (aboveBase) {
    console.log(`land-one: ${versionBefore} is already above ${baseRef}'s ${versionAtBase} - no bump`);
  } else {
    const applied = nodeOk(root, path.join(root, "tools", "version.mjs"), ["apply", opt.level, "--no-claim", "--remote", remote]);
    for (const line of applied.out.split("\n").filter(Boolean)) console.log(`  ${line}`);
    if (!applied.ok) return fail(5, `the bump was refused - ${applied.said}`);
  }
  const version = pkgVersion(root);
  if (!version) return fail(5, "package.json carries no readable version after the bump");

  // ---- step 6: the tag, at HEAD ----
  stepLine(6, stepText(base, remote)[5]);
  const tag = `v${version}`;
  const tagAt = gitOk(root, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`]);
  const head = gitOk(root, ["rev-parse", "HEAD"]);
  if (tagAt === head) {
    console.log(`land-one: ${tag} is at ${head.slice(0, 7)}`);
  } else {
    const anchored = nodeOk(root, path.join(root, "tools", "version.mjs"), ["tag", "--ref", "HEAD", ...(tagAt ? ["--force"] : [])]);
    for (const line of anchored.out.split("\n").filter(Boolean)) console.log(`  ${line}`);
    if (!anchored.ok) return fail(6, `${tag} could not be anchored at HEAD - ${anchored.said}`);
    const now = gitOk(root, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`]);
    if (now !== head) return fail(6, `${tag} reads ${String(now).slice(0, 7) || "nothing"}, not HEAD ${String(head).slice(0, 7)}`);
    console.log(`land-one: ${tag} anchored at ${head.slice(0, 7)}`);
  }

  // ---- step 7: one push, both refs ----
  stepLine(7, stepText(base, remote)[6]);
  // The files this landing carries, measured against the point the branch forked from: a rebase, a squash and a
  // merge commit each re-create the branch's commits, so the landed change is the branch's own diff against its
  // fork, never the diff of one commit after the merge. Read here, before the push, while HEAD is still the change.
  const fork = gitOk(root, ["merge-base", "HEAD", baseRef]) || baseSha;
  const touched = (gitOk(root, ["diff", "--name-only", "--diff-filter=d", fork, "HEAD"]) || "").split("\n").filter(Boolean);
  console.log(
    `land-one: ${touched.length} file${touched.length === 1 ? "" : "s"} to land${touched.length ? ` - ${touched.slice(0, 5).join(", ")}${touched.length > 5 ? ` and ${touched.length - 5} more` : ""}` : " (the branch was fast-forwarded onto the base)"}`,
  );
  const pushed = gitOkBecause(root, ["push", "--atomic", "--set-upstream", remote, `HEAD:refs/heads/${landingBranch}`, `refs/tags/${tag}`]);
  if (!pushed.ok) {
    return fail(
      7,
      `the push was refused - ${said(pushed.said)}. --atomic means neither ref moved: a tag another lane already carries is a number this branch cannot claim, and the fix is to re-bump (node tools/version.mjs claim, then run this again)`,
    );
  }
  const branchThere = (gitOk(root, ["ls-remote", remote, `refs/heads/${landingBranch}`]) || "").split(/\s+/)[0] || "";
  const tagThere = (gitOk(root, ["ls-remote", remote, `refs/tags/${tag}^{}`]) || "").split(/\s+/)[0] || (gitOk(root, ["ls-remote", remote, `refs/tags/${tag}`]) || "").split(/\s+/)[0] || "";
  if (branchThere !== head) return fail(7, `${remote}/${landingBranch} reads ${branchThere.slice(0, 7) || "nothing"}, not ${head.slice(0, 7)} - the push did not land`);
  if (tagThere !== head) return fail(7, `${remote} carries ${tag} at ${tagThere.slice(0, 7) || "nothing"}, not ${head.slice(0, 7)} - the tag is not anchored on the commit this landing pushes`);
  console.log(`land-one: pushed ${landingBranch} and ${tag} in one atomic push - ${remote}/${landingBranch} is at ${head.slice(0, 7)}`);

  // ---- step 8: one PR, reused when the branch already has one ----
  stepLine(8, stepText(base, remote)[7]);
  const gh = ghRunner(opt);
  let pr = readPr(gh, landingBranch);
  if (pr && pr.baseRefName && pr.baseRefName !== base) {
    return fail(8, `PR #${pr.number} already exists for ${landingBranch} but targets ${pr.baseRefName}, not ${base} - land:pr lands ${base}, so retarget the pull request or close it first`);
  }
  if (pr) {
    console.log(`land-one: PR #${pr.number} already exists for ${landingBranch} (${pr.state}) - reusing it`);
  } else {
    const text = prText(root, { branch, base, remote, from: baseRef, versionFrom: versionBefore, versionTo: version });
    try {
      const url = gh(["pr", "create", "--base", base, "--head", landingBranch, "--title", text.title, "--body", text.body]);
      console.log(`land-one: opened ${url.split("\n").filter(Boolean).slice(-1)[0] || "a pull request"}`);
    } catch (e) {
      return fail(8, `gh could not open the pull request - ${said(e)}`);
    }
    pr = readPr(gh, landingBranch);
    if (!pr || pr.number == null) return fail(8, `the pull request was created but gh cannot read it back for ${landingBranch}`);
  }
  console.log(`land-one: PR #${pr.number} ${pr.url || ""} targets ${base}`);

  // ---- step 9: land it, through land:pr ----
  stepLine(9, stepText(base, remote)[8]);
  // GitHub computes mergeability lazily after a push, and land:pr refuses UNKNOWN by name rather than guessing. That
  // one answer is worth waiting for, briefly: six attempts, five seconds apart, well inside the ten-second ceiling
  // this tool imposes on any single wait.
  let landed = { ok: false, out: "", said: "" };
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    landed = nodeOk(root, path.join(root, "tools", "land-pr.mjs"), [String(pr.number), ...(opt.squash ? ["--squash"] : []), ...(opt.gh ? ["--gh-script", opt.gh] : [])], 600000);
    if (landed.ok) break;
    if (!/has not finished computing/.test(landed.out)) break;
    if (attempt === 6) break;
    console.log(`land-one: GitHub has not computed mergeability yet - reading again in 5s (${attempt}/6)`);
    await sleep(5000);
  }
  for (const line of landed.out.split("\n").filter(Boolean)) console.log(`  ${line}`);
  if (!landed.ok) return fail(9, `land:pr refused or failed - ${landed.said}`);

  // ---- step 10: the read-back ----
  stepLine(10, stepText(base, remote)[9]);
  const after = readPr(gh, pr.number);
  if (!after) return fail(10, `gh cannot read PR #${pr.number} back - nothing proves the landing`);
  if (after.state !== "MERGED") return fail(10, `PR #${pr.number} reads ${after.state}, not MERGED - the landing did not take`);
  const mergeCommit = after.mergeCommit && (after.mergeCommit.oid || after.mergeCommit);
  if (!mergeCommit) return fail(10, `PR #${pr.number} is MERGED but carries no merge commit - the tip cannot be named`);

  const fetchedAgain = gitOkBecause(root, ["fetch", "--prune", remote, base]);
  if (!fetchedAgain.ok) return fail(10, `the PR is MERGED but the base could not be fetched for the file proof - ${said(fetchedAgain.said)}`);
  // `cat-file -e` prints nothing on success, so the absence test is against null, not against a falsy string.
  const absent = touched.filter((file) => gitOk(root, ["cat-file", "-e", `${baseRef}:${file}`]) === null);
  if (absent.length) return fail(10, `${absent.length} touched file${absent.length === 1 ? " is" : "s are"} not on ${baseRef}: ${absent.slice(0, 5).join(", ")} - the landing did not carry them`);

  console.log(`land-one: PR #${pr.number} reads MERGED at ${String(mergeCommit).slice(0, 7)}`);
  console.log(`land-one: ${touched.length} touched file${touched.length === 1 ? "" : "s"} present on ${baseRef}`);
  console.log(
    `land-one: done - PR #${pr.number} landed at ${String(mergeCommit).slice(0, 7)}, ${tag} at ${head.slice(0, 7)}, ${touched.length} file${touched.length === 1 ? "" : "s"} on ${baseRef}`,
  );
  return 0;
}

// node, with the tool's own lines captured: the bump, the tag and land:pr each print a record a reader wants to see,
// and a failure has to be quotable rather than swallowed.
function nodeOk(cwd, script, args, timeout = 300000) {
  try {
    const out = run(process.execPath, [script, ...args], { cwd, timeout });
    return { ok: true, out, said: "" };
  } catch (e) {
    const out = `${e.stdout || ""}${e.stderr || ""}`.trim();
    return { ok: false, out, said: String((e.stderr || e.stdout || e.message || "").trim().split("\n").filter(Boolean).slice(-1)[0] || "unknown error") };
  }
}

function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v || "").trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(`land-one: ${e && e.message ? e.message : e}`);
    process.exit(1);
  });
}
