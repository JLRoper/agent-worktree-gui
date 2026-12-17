#!/usr/bin/env node
// tools/land-pr.mjs - one command that LANDS, RENDERS and ANCHORS: merge the pull request, bring the primary
// checkout to the merged tip, move the release's tag onto the commit the merge produced, render CHANGELOG.md
// there, and prove the check reads current.
//
// WHY: every `gh pr merge --rebase --admin` bypasses the pre-push hook that renders, so a landing that stopped at
// "merged" left CHANGELOG.md stale at the next tip. It happened at 1.53.6, at 1.60.0 through 1.60.3, at 1.65.0 and
// at 1.65.3 - because the render was a SECOND command an agent had to remember, in a brief that named only the
// merge. `tools/land.mjs` already renders; what was missing was the half that comes before it. This is that half,
// and it is composed rather than duplicated: the merge and the fast-forward, then land.mjs's own render, then the
// check in the check's own words.
//
//   node tools/land-pr.mjs [<pr>]        merge the PR (this branch's when no number is given), fast-forward the
//                                        primary checkout to the merged tip, run tools/land.mjs there, and confirm
//                                        `tools/changelog.mjs --check` reads current
//   node tools/land-pr.mjs --check       judge only: read the PR and the primary checkout, say whether the command
//                                        would merge, and read the record a landing leaves - a MERGED PR whose
//                                        checkout carries the merge and whose changelog is current is DONE, and a
//                                        merged one whose render is missing fails by name. Reads GitHub's own
//                                        mergeable and mergeStateStatus and refuses CONFLICTING, DIRTY and UNKNOWN
//                                        by name. Writes and merges nothing.
//
// The refusals all happen BEFORE the merge, which is the property that makes this safe to run: a primary checkout
// on another branch, a checkout carrying tracked changes, a checkout with commits the base does not have, a PR
// that targets another base, or a PR GitHub itself reads as CONFLICTING or DIRTY are all judged first. The one
// thing worse than a stale changelog is a merge that cannot be followed by its render, because then nobody owns
// the render.
//
// A rebase merge GitHub will not perform - a turnover branch that merged the base into itself carries merge
// commits, and GitHub refuses to rebase those - falls back to `--squash --admin`, and the merged tree is proved
// against the branch tip before the landing is called finished. A squash collapses commits, so only the TREE
// proves nothing was dropped. A tree that differs from the branch tip ONLY in CHANGELOG.md is not a stopped
// landing: the branch carried a render made before other landings, the merge kept the base's copy, and the render
// below rewrites that file from the merged history, so the tag move and the render still run. Any other dropped
// path still stops the landing before the checkout moves, with the same sentence it has always printed.
//
// A BRANCH WHOSE BUMP WAS TAKEN MOVES ITS NUMBER HERE. The number is chosen on the branch, from what main said
// when the branch was cut, and spent at the merge; when main takes that same number in between, the merge
// re-creates the bump commit as a no-op, the release tag stays on the commit that got there first, and the change
// lands one commit after the release its number names (v1.210.2 named f499a264 while the replay guard landed at
// cc11a4b). So before anything is merged the branch's package.json is read against origin/main's again; when it is
// not above it, the number is moved on the branch's own tip, pushed, and the PR is read again. The release tag then
// names the commit that first declares the number, which is the one the merge re-creates from that push.
//
// A SALVAGE COMMIT IS FOLDED, NEVER LANDED. The panel commits a reaped run's uncommitted files as
// `wip: row <id> salvaged from run <run>` (lib/jobs.js). Landed by a rebase, that machine subject reaches the base
// as its own commit and tools/changelog.mjs lists it under "### Other" - which is how five of them were published
// by v2.26.0. So before the merge, the branch's own commits are read; each salvage commit is folded into the
// commit that follows it (the successor's tree already carries the salvaged files, so the fold preserves every
// tree byte for byte), the branch is rewritten locally and force-pushed with a lease, and the land log names each
// fold. A salvage commit with no successor, a salvage merge commit, or a landing run from a tree that is not the
// PR's branch falls back to `--squash --admin`, which collapses the branch to one commit so no salvage subject
// reaches the base either way. The renderer's own predicate is the second net for a landing by hand.
//
// The render itself stays in tools/land.mjs - the incremental path, the one-file commit, the docs-only push and
// the proof are already there, and a second implementation would drift from it. This tool's own output is the
// landing's record: the merge commit, the tip the checkout moved to, and the release count the check printed.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { repoRoot } from "./release-history.mjs";
import { isSalvageSubject } from "./changelog-scope.mjs";
import { moveReleaseTag } from "./release-tag.mjs";
import { compareVersions, inferLevel, nextVersion } from "./version-number.mjs";

const DASHED = "\u2014"; // the separator tools/changelog.mjs and tools/land.mjs print

function run(cmd, args, { cwd, timeout = 120000 } = {}) {
  const r = execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return String(r || "").trim();
}

function git(root, args) {
  return run("git", ["-C", root, ...args]);
}

function gitOk(root, args) {
  try {
    return git(root, args);
  } catch {
    return null;
  }
}

// Whether a rev resolves here. A PR head that this clone does not carry is not an error: the tree proof then uses
// the tip of the tree the landing runs in.
function gitHas(root, rev) {
  try {
    git(root, ["cat-file", "-e", rev]);
    return true;
  } catch {
    return false;
  }
}

// ---------- the pure half: what is this landing ----------

export function parseArgs(argv) {
  const opt = { pr: null, base: "main", remote: null, check: false, fetch: true, gh: null, help: false, method: "rebase", admin: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--check") opt.check = true;
    else if (a === "--base") opt.base = String(argv[(i += 1)] || "");
    else if (a === "--remote") opt.remote = String(argv[(i += 1)] || "");
    else if (a === "--no-fetch") opt.fetch = false;
    // The landing prompt names the route it wants: `npm run land:pr -- <n> --squash --admin`. Every merge this
    // command makes already carries --admin, and the flag is accepted so that prompt runs as written instead of
    // failing on a second spelling of the same bypass. --rebase is the default and is accepted for symmetry.
    else if (a === "--squash") opt.method = "squash";
    else if (a === "--rebase") opt.method = "rebase";
    else if (a === "--admin") opt.admin = true;
    // A test seam, not a feature: the suite answers for gh with a script, so the orchestration (which gh
    // arguments, in which order, against which checkout) is proved without a live pull request.
    else if (a === "--gh-script") opt.gh = String(argv[(i += 1)] || "");
    else if (a === "--help" || a === "-h") opt.help = true;
    else if (/^\d+$/.test(a) || /^https?:\/\//.test(a)) opt.pr = a;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opt;
}

// GitHub's own answer about whether it can merge, reduced to the two fields the plan and `--check`'s verdict both
// read. `mergeable` is MERGEABLE, CONFLICTING or UNKNOWN; `mergeStateStatus` adds DIRTY for a branch carrying
// conflicts, plus BLOCKED (branch protection, which --admin is for) and BEHIND (a base that moved, which a merge
// handles). An absent field reads UNKNOWN, the honest default: GitHub computes mergeability lazily after a push.
export function mergeRead(pr) {
  return {
    mergeable: String((pr && pr.mergeable) || "UNKNOWN").toUpperCase(),
    mergeStateStatus: String((pr && pr.mergeStateStatus) || "UNKNOWN").toUpperCase(),
  };
}

// The refusal GitHub's own answer earns, or null when nothing in it forbids the merge. CONFLICTING and DIRTY are
// the two that mean GitHub cannot merge this at all, and each is named by the field it was read from. UNKNOWN is
// neither a no nor a yes - after a push GitHub has not computed it yet - so it is refused AS UNKNOWN rather than
// borrowing either answer.
export function mergeRefusal(pr) {
  const read = mergeRead(pr);
  if (read.mergeable === "CONFLICTING") return { field: "mergeable", value: "CONFLICTING", unknown: false };
  if (read.mergeStateStatus === "DIRTY") return { field: "mergeStateStatus", value: "DIRTY", unknown: false };
  if (read.mergeable === "UNKNOWN") return { field: "mergeable", value: "UNKNOWN", unknown: true };
  if (read.mergeStateStatus === "UNKNOWN") return { field: "mergeStateStatus", value: "UNKNOWN", unknown: true };
  return null;
}

// The PR as gh reports it, reduced to the facts the landing judges. `merged` is the only state this command acts
// on; a CLOSED PR is a refusal, because landing a closed one is somebody else's PR and somebody else's branch.
// `mergeable` and `mergeStateStatus` are GitHub's answer, read here so the plan can refuse before any merge is
// attempted; `headCommit` is the PR's head sha, which the tree proof prefers when this clone carries it.
export function readPullRequest(json) {
  const view = typeof json === "string" ? JSON.parse(json) : json || {};
  const state = String(view.state || "").toUpperCase();
  return {
    number: view.number ?? null,
    url: view.url || null,
    state,
    merged: state === "MERGED",
    mergeCommit: view.mergeCommit && view.mergeCommit.oid ? String(view.mergeCommit.oid) : null,
    base: view.baseRefName || null,
    head: view.headRefName || null,
    headCommit: view.headRefOid ? String(view.headRefOid) : null,
    ...mergeRead(view),
  };
}

// The decision, every input named. It is made before anything is merged, so `why` is also the reason nothing was
// touched. `tracked` is the count of TRACKED changes in the primary checkout: an untracked file cannot enter a
// one-file commit (tools/land.mjs stages CHANGELOG.md and refuses when the index holds anything else), but a
// modified tracked file means the tree the render would describe is not the tree HEAD says it is.
export function landPrPlan({ pr, base, primaryBranch, tracked, ahead, behind, dirtyLines = [], method = "rebase" }) {
  // The route the caller asked for, named in every message that offers one: a squash and a rebase leave different
  // history, and the fix for a CONFLICTING branch differs too (a squash route merges the base INTO the branch; a
  // rebase route replays it, which is what GitHub's own rebase would produce).
  const via = method === "squash" ? "--squash --admin" : "--rebase --admin";
  const clearConflict =
    method === "squash"
      ? `merge ${base} into the branch, push it and run this again`
      : `rebase it onto ${base}, force-push and run this again`;
  if (!pr || !pr.state) {
    return { action: "refuse", why: "gh did not report a pull request - nothing to land" };
  }
  if (pr.state === "CLOSED") {
    return { action: "refuse", why: `PR #${pr.number} is CLOSED, not MERGED - there is nothing to land; reopen it, or open a new pull request` };
  }
  if (pr.base && pr.base !== base) {
    return { action: "refuse", why: `PR #${pr.number} targets ${pr.base}, not ${base} - this command lands ${base} and renders its changelog` };
  }
  // GitHub's own answer, refused by name BEFORE anything is merged. A branch GitHub cannot rebase (a turnover
  // branch carrying merge commits) and a branch GitHub reads as conflicting both used to surface only after the
  // command had decided to proceed, which is how PR #956 cost a run. A MERGED PR is exempt: GitHub stops computing
  // mergeability once a PR is merged, and there is no merge left to gate.
  if (!pr.merged) {
    const blocked = mergeRefusal(pr);
    if (blocked && blocked.unknown) {
      const read = mergeRead(pr);
      return {
        action: "refuse",
        why: `GitHub has not finished computing whether PR #${pr.number} can merge (mergeable ${read.mergeable}, mergeStateStatus ${read.mergeStateStatus}) - that is not a no and not a yes, so this command will not guess; re-read it in a moment`,
      };
    }
    if (blocked) {
      return {
        action: "refuse",
        why:
          blocked.value === "CONFLICTING"
            ? `PR #${pr.number} is CONFLICTING against ${base} (mergeable CONFLICTING) - GitHub cannot merge it until the branch carries ${base}: ${clearConflict}`
            : `PR #${pr.number} is DIRTY against ${base} (mergeStateStatus DIRTY) - GitHub reads the branch as carrying conflicts: ${clearConflict}`,
      };
    }
  }
  if (primaryBranch !== base) {
    return {
      action: "refuse",
      why: `the primary checkout is on ${primaryBranch || "a detached HEAD"}, not ${base} - the render belongs to ${base}'s own tip, so switch it there and run again`,
    };
  }
  if (tracked > 0) {
    const sample = dirtyLines.slice(0, 5).join("; ");
    return {
      action: "refuse",
      why: `the primary checkout carries ${tracked} tracked change${tracked === 1 ? "" : "s"} (${sample}) - the render is one commit of one file, and a checkout somebody is editing cannot show that the commit is the whole of it`,
    };
  }
  if (ahead > 0) {
    return {
      action: "refuse",
      why: `the primary checkout carries ${ahead} commit${ahead === 1 ? "" : "s"} ${pr.base || base} does not have - the fast-forward would have to rewrite them, and a render made after that is not a render of the merged tip; move those commits to a branch first`,
    };
  }
  if (pr.merged) {
    return { action: "skip-merge", why: `PR #${pr.number} is already MERGED${pr.mergeCommit ? ` at ${pr.mergeCommit.slice(0, 7)}` : ""} - only the fast-forward and the render are left` };
  }
  const { mergeable, mergeStateStatus } = mergeRead(pr);
  return {
    action: "merge",
    why: `PR #${pr.number} would be merged with ${via} (mergeable ${mergeable}, mergeStateStatus ${mergeStateStatus}), the primary checkout fast-forwarded ${behind || 0} commit${behind === 1 ? "" : "s"}, and the changelog rendered at the merged tip`,
  };
}

const short = (oid) => String(oid || "").slice(0, 7);

// A rebase or a squash re-creates the branch's content on a NEW commit, so the tree is the only thing that survives
// the merge - and comparing trees is what proves the landing carried the branch whole. A merged tree equal to the
// branch tip's is byte identity. When the base moved after the branch was cut, the merged tree is instead the tree
// of a merge between that base and the tip, which is what GitHub's own merge produces; that still proves every
// branch change is present. Anything else is content the landing dropped or changed, and must not be reported.
export function verifyMergedTree({ mergedTree, tipTree, expectedTree, tipCommit, mergedCommit, base }) {
  if (!mergedTree) {
    return { ok: false, identical: false, why: `the merged commit ${short(mergedCommit)} carries no readable tree, so this landing cannot be proved` };
  }
  if (tipTree && mergedTree === tipTree) {
    return {
      ok: true,
      identical: true,
      why: `the merged tree ${short(mergedTree)} is byte-identical to the branch tip ${short(tipCommit)}`,
    };
  }
  if (expectedTree && mergedTree === expectedTree) {
    return {
      ok: true,
      identical: false,
      why: `the merged tree ${short(mergedTree)} is the merge of ${base} and the branch tip ${short(tipCommit)}, so every branch change is present (${base} moved after the branch was cut)`,
    };
  }
  return {
    ok: false,
    identical: false,
    why:
      `the merged tree ${short(mergedTree)} is neither the branch tip ${short(tipCommit)}` +
      (expectedTree ? ` nor the merge of ${base} and it (${short(expectedTree)})` : "") +
      ` - the landing dropped or changed content, so it cannot be reported as finished`,
  };
}

// The one delta a landing can repair in the same run. A branch that carried a render made before other landings
// brings its own CHANGELOG.md, and the merge can keep the base's copy instead: the merged tree then differs from
// the branch tip, but only in that one file. The render that follows rewrites CHANGELOG.md from the merged
// history, so the file the merge chose cannot be content the landing lost - the tag move and the render must
// still run. Any other path is a real drop, and the landing stops and says so.
export const CHANGELOG_PATH = "CHANGELOG.md";

export function changelogOnlyDelta(statusLines = []) {
  const paths = [];
  for (const raw of Array.isArray(statusLines) ? statusLines : []) {
    const line = String(raw ?? "").trim();
    if (!line) continue;
    // `--name-status` writes `<status>\t<path>`; a rename or copy carries a second path, and both are changes.
    // The whitespace split is the fallback for a line that lost its tab (a caller's own fixture, not git's).
    const parts = line.includes("\t") ? line.split("\t") : line.split(/\s+/);
    for (const part of parts.slice(1)) {
      const at = part.trim();
      if (at) paths.push(at);
    }
  }
  return paths.length > 0 && paths.every((at) => at === CHANGELOG_PATH);
}

// ---------- the salvage fold ----------

// The fold, as a decision over the branch's own commits (oldest first, each {sha, parents, subject}). Consecutive
// salvage commits group together and are folded into the first commit that is not one: that successor's tree
// already carries the salvaged files, so dropping them changes no tree and leaves the successor's own message as
// the one record of the work. `alone` is a salvage commit with nothing after it, `merges` one that is a merge:
// neither can be folded by dropping, and the landing squashes the branch to one commit instead.
export function salvageFoldPlan(commits = []) {
  const folds = [];
  const alone = [];
  const merges = [];
  let group = [];
  for (const c of commits) {
    if (isSalvageSubject(c.subject)) {
      if ((c.parents || []).length > 1) {
        merges.push(c);
        continue;
      }
      group.push(c);
      continue;
    }
    if (group.length) {
      folds.push({ commits: group, into: c });
      group = [];
    }
  }
  if (group.length) alone.push(...group);
  return { folds, alone, merges };
}

// The one sentence a landing prints for a fold plan: what it will fold, into what, by short sha and subject. The
// same sentence serves `--check` (with "would fold") and the real landing (with "folded"), so a reader of either
// reads the same facts.
export function foldSentence(folds) {
  const one = (f) => {
    const from = f.commits.map((c) => `${short(c.sha)} "${c.subject}"`).join(", ");
    return `${from} into ${short(f.into.sha)} "${f.into.subject}"`;
  };
  return folds.map(one).join("; ");
}

// One commit object with its parent lines replaced and every other byte kept: the tree, the author, the committer
// and the message are what make the commit the same change, so a fold moves only the parent links. The parent
// lines sit directly after the tree line in the object git writes; they are inserted there so the header keeps its
// order even when the commit carries a signature.
export function rewriteParents(raw, newParents = []) {
  const lines = String(raw || "").split("\n");
  const kept = [];
  let wrote = false;
  for (const line of lines) {
    if (line.startsWith("parent ")) continue;
    kept.push(line);
    if (!wrote && line.startsWith("tree ")) {
      for (const p of newParents) kept.push(`parent ${p}`);
      wrote = true;
    }
  }
  return kept.join("\n");
}

// The branch's own commits, oldest first, with the parents the rewrite needs: one `git log` over the range the
// landing is about to merge. A commit this clone is missing is not read here at all - the range is the tip's own.
function branchCommits(root, from, tip) {
  const raw = git(root, ["log", "--reverse", "--topo-order", "--format=%H%x1f%P%x1f%s", `${from}..${tip}`]);
  return String(raw || "")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha = "", parents = "", subject = ""] = line.split("\x1f");
      return { sha: sha.trim(), parents: parents.trim() ? parents.trim().split(/\s+/) : [], subject: subject.trim() };
    })
    .filter((c) => c.sha);
}

// `git hash-object -t commit -w --stdin` with the rewritten object on stdin: the one way to write a commit whose
// every byte but the parent lines is the original's.
function writeCommitObject(root, text) {
  const out = execFileSync("git", ["-C", root, "hash-object", "-t", "commit", "-w", "--stdin"], {
    encoding: "utf8",
    input: text,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return String(out || "").trim();
}

// The rewrite itself: every non-salvage commit is re-created with its parent remapped, every salvage commit is
// collapsed onto its own (mapped) parent, and the branch is moved and force-pushed with a lease so a branch that
// moved under the landing is refused rather than overwritten. The tip's tree is proved equal before anything is
// written, because that is the property the fold exists to keep: no content moves, only one commit stops existing.
function foldSalvage({ root, baseRef, tipCommit, branch, remote, folds }) {
  const dirty = (gitOk(root, ["status", "--porcelain", "-uno"]) || "").split("\n").filter(Boolean);
  if (dirty.length) {
    return {
      ok: false,
      error: `this tree carries ${dirty.length} tracked change${dirty.length === 1 ? "" : "s"} (${dirty.slice(0, 3).join("; ")}), so a rewritten branch would carry somebody else's work`,
    };
  }
  const salvage = new Set(folds.flatMap((f) => f.commits.map((c) => c.sha)));
  const map = new Map();
  try {
    for (const c of branchCommits(root, baseRef, tipCommit)) {
      if (salvage.has(c.sha)) {
        // A dropped commit attaches its children to the mapped first parent. salvageFoldPlan refuses a merge, so
        // there is exactly one parent to follow here.
        map.set(c.sha, map.get(c.parents[0]) || c.parents[0]);
        continue;
      }
      const parents = c.parents.map((p) => map.get(p) || p);
      const raw = git(root, ["cat-file", "commit", c.sha]);
      map.set(c.sha, writeCommitObject(root, rewriteParents(raw, parents)));
    }
  } catch (e) {
    return { ok: false, error: `the branch could not be rewritten - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}` };
  }
  const newTip = map.get(tipCommit);
  if (!newTip) return { ok: false, error: `the branch tip ${short(tipCommit)} was not in the range ${baseRef}..${tipCommit}, so nothing could be folded` };
  const newTree = gitOk(root, ["rev-parse", `${newTip}^{tree}`]);
  const oldTree = gitOk(root, ["rev-parse", `${tipCommit}^{tree}`]);
  if (!newTree || newTree !== oldTree) {
    return { ok: false, error: `the rewritten tip ${short(newTip)} carries tree ${short(newTree)}, not the branch's ${short(oldTree)} - the fold would change content, so it is refused` };
  }
  try {
    git(root, ["update-ref", `refs/heads/${branch}`, newTip, tipCommit]);
  } catch (e) {
    return { ok: false, error: `the branch could not be moved to the folded tip - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}` };
  }
  try {
    git(root, ["push", `--force-with-lease=refs/heads/${branch}:${tipCommit}`, remote, `refs/heads/${branch}:refs/heads/${branch}`]);
  } catch (e) {
    // The local ref moves back so the tree is left exactly as it was found; the remote was never touched.
    try {
      git(root, ["update-ref", `refs/heads/${branch}`, tipCommit, newTip]);
    } catch {
      /* the rollback is a courtesy; the error below already says the push failed */
    }
    return {
      ok: false,
      error: `the fold is written locally but the push to ${remote} was refused (the local branch was moved back) - ${String((e.stderr || e.message || "").trim().split("\n").filter(Boolean).slice(-1)[0] || "unknown error")}`,
    };
  }
  const there = (gitOk(root, ["ls-remote", remote, `refs/heads/${branch}`]) || "").split(/\s+/)[0] || "";
  if (there !== newTip) {
    return { ok: false, sha: newTip, error: `the push returned, but ${remote}/${branch} reads ${short(there) || "nothing"}, not ${short(newTip)}` };
  }
  return { ok: true, sha: newTip, before: tipCommit, tree: newTree };
}

// ---------- the number, re-checked at landing time ----------

// The decision, pure: the branch's number against the base's, and the tags the remote already carries. `carry` is
// the ordinary landing (the branch is above the base). `move` is the row-870 case: the base has caught up with, or
// passed, the branch's number, so merging it would re-create the bump commit as a no-op. `unknown` is said rather
// than guessed when either side is unreadable.
export function landingBump({ branchVersion, baseVersion, tags = [], level = null, baseRef = "origin/main" }) {
  if (!branchVersion || !baseVersion) {
    return {
      action: "unknown",
      why: `the branch's package.json reads ${branchVersion || "nothing"} and ${baseRef} reads ${baseVersion || "nothing"}, so there is no number to compare`,
    };
  }
  const order = compareVersions(branchVersion, baseVersion);
  if (order === null) {
    return { action: "unknown", why: `${branchVersion} and ${baseVersion} are not both major.minor.patch numbers, so there is no number to compare` };
  }
  if (order > 0) {
    return { action: "carry", version: branchVersion, baseVersion, why: `the branch's bump ${branchVersion} is above ${baseRef}'s ${baseVersion}` };
  }
  const at = level || inferLevel(branchVersion, baseVersion);
  const held = new Set(tags || []);
  let to = nextVersion(baseVersion, at);
  for (let guard = 0; to && guard < 64; guard += 1) {
    const cmp = compareVersions(to, baseVersion);
    if (cmp !== null && cmp > 0 && !held.has(to)) break;
    to = nextVersion(to, at);
  }
  if (!to) {
    return { action: "unknown", why: `no free number above ${baseRef}'s ${baseVersion} at ${at}` };
  }
  return {
    action: "move",
    from: branchVersion,
    baseVersion,
    to,
    level: at,
    why:
      `the branch's bump ${branchVersion} is already carried by ${baseRef} (${baseVersion}), so the merge would ` +
      `re-create it as a no-op and its tag would name the base's commit - the number must move to ${to}`,
  };
}

// The version a ref's package.json declares, or null when the ref or the file cannot be read.
function versionFromRef(root, ref) {
  const shown = gitOk(root, ["show", `${ref}:package.json`]);
  if (shown === null) return null;
  try {
    const v = JSON.parse(shown).version;
    return v == null ? null : String(v).trim() || null;
  } catch {
    return null;
  }
}

// Every v<major>.<minor>.<patch> tag the remote carries, as a list of numbers. Bounded, and a remote that cannot be
// read degrades to this checkout's tags with a note: the tag move at the end reads origin for itself, so a number
// missed here costs a step, never a wrong anchor.
export function remoteVersionTags(root, remote) {
  if (!remote) return { versions: [], note: "no remote named, so only this checkout's tags were read" };
  const local = () =>
    (gitOk(root, ["tag", "-l"]) || "")
      .split("\n")
      .map((t) => /^v(\d+\.\d+\.\d+)$/.exec(t.trim()))
      .filter(Boolean)
      .map((m) => m[1]);
  let text;
  try {
    text = run("git", ["-C", root, "ls-remote", "--tags", remote], { cwd: root, timeout: 15000 });
  } catch (e) {
    const said = String((e.stderr || e.message || "").trim().split("\n").filter(Boolean)[0] || "unknown error");
    return { versions: local(), note: `could not read ${remote}'s tags (${said}), so only this checkout's tags were read` };
  }
  const versions = [];
  for (const line of String(text || "").split("\n")) {
    const ref = line.split("\t")[1] || "";
    const m = /^refs\/tags\/v(\d+\.\d+\.\d+)$/.exec(ref);
    if (m) versions.push(m[1]);
  }
  return { versions, note: null };
}

// Move the number on the branch itself, so the merge carries it like any other bump and the tag names the commit
// the merge re-creates from it. Only a clean tip can be written: a bump commit carries package.json and nothing
// else, and a tree with somebody's edits in it must not become a commit under a version number.
function moveBranchBump({ root, to, remote, branch }) {
  const dirty = (gitOk(root, ["status", "--porcelain", "-uno"]) || "").split("\n").filter(Boolean);
  if (dirty.length) {
    return {
      ok: false,
      error: `this tree carries ${dirty.length} tracked change${dirty.length === 1 ? "" : "s"} (${dirty.slice(0, 3).join("; ")}), so a bump commit would carry somebody else's work`,
    };
  }
  const file = path.join(root, "package.json");
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return { ok: false, error: `no package.json at ${file}` };
  }
  let wrote = false;
  const out = text.replace(/^([ \t]*"version"[ \t]*:[ \t]*")[^"]*(")/m, (_m, a, b) => {
    wrote = true;
    return a + to + b;
  });
  if (!wrote) return { ok: false, error: "could not find a top-level \"version\" line to write" };
  writeFileSync(file, out);
  try {
    git(root, ["add", "--", "package.json"]);
    git(root, ["commit", "-q", "-m", `chore: ${to} - the version this landing carries`, "--", "package.json"]);
  } catch (e) {
    return {
      ok: false,
      error: `the number is written but the bump commit refused - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}`,
    };
  }
  const sha = git(root, ["rev-parse", "HEAD"]);
  try {
    git(root, ["push", remote, `HEAD:refs/heads/${branch}`]);
  } catch (e) {
    return {
      ok: false,
      sha,
      error: `the bump commit ${short(sha)} is local, but the push to ${remote} was refused - ${String((e.stderr || e.message || "").trim().split("\n").filter(Boolean).slice(-1)[0] || "unknown error")}`,
    };
  }
  const there = (gitOk(root, ["ls-remote", remote, `refs/heads/${branch}`]) || "").split(/\s+/)[0] || "";
  if (there !== sha) {
    return { ok: false, sha, error: `the push returned, but ${remote}/${branch} reads ${short(there) || "nothing"}, not ${short(sha)}` };
  }
  return { ok: true, sha };
}

// A rebase merge GitHub refuses because of what the branch carries. A turnover branch that merged the base into
// itself has merge commits, and GitHub will not rebase those - PR #956 hit exactly that, and the merge step could
// not run at all. Only this refusal licenses the squash fallback; any other error is reported as it always was.
export function rebaseRefused(text) {
  const said = String(text || "");
  if (!said) return false;
  if (/can'?t be rebased|cannot be rebased|has merge commits|contains merge commits|with merge commits/i.test(said)) return true;
  if (/rebase/i.test(said) && /not allowed|disabled|not permitted|does not allow|refus/i.test(said)) return true;
  return false;
}

// `changelog: CHANGELOG.md is current` followed by the release count (the separator is DASHED, kept out of this
// source): the count the landing reports, read from the line both tools print rather than counted a second way.
export function releaseCount(text) {
  const m = String(text || "").match(new RegExp(`${DASHED} (\\d+) releases`));
  return m ? Number(m[1]) : null;
}

// The one line worth repeating out of a tool's output, with the long dash these tools print turned into a plain
// one: this file's own sentences carry no long dash, and a reader should not see two spellings of one separator.
const plainDash = (text) => String(text || "").split(DASHED).join("-");

// What a failed step said, in one line: the sentence a tool or a node process named its failure in ("land: ...",
// "Error: ...", "fatal: ..."), else the first thing it printed, else node's own message. Stack frames are never
// repeated - they are exactly why a thrown step reads as noise instead of a next move.
function failureLine(e) {
  const lines = `${(e && e.stdout) || ""}\n${(e && e.stderr) || ""}`
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const named = lines.find((line) => /^(?:(?:[A-Za-z_$][\w.$]*)?Error:|land:|changelog:|fatal:)/.test(line));
  const picked = named || lines[0] || String((e && e.message) || e || "").split("\n")[0] || "unknown error";
  return plainDash(picked.replace(/^(?:land|changelog):\s*/, "").replace(/^Error:\s*/, ""));
}

// A step after the merge, run through one boundary. THE MERGE CANNOT BE UNDONE, so nothing in the post-merge half
// may leave this process as a stack trace: a thrown step is reported in one line naming the step and what it said,
// which is the difference between an operator who knows whether the landing was good and one who cannot tell.
// `stop` marks the steps the rest of the landing cannot live without; the others are reported and the landing
// carries on, because a step the next one repeats (the tag move lives in tools/land.mjs too) must not cost the
// render.
function postMergeStep({ name, mergeCommit, stop = false }, fn) {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    const said = failureLine(e);
    const at = mergeCommit ? ` at ${short(mergeCommit)}` : "";
    const again = stop ? "; the merge cannot be undone, so fix the cause and run npm run land:pr again" : "";
    console.error(`land-pr: ${name} failed after the merge landed${at} - ${said}${again}`);
    return { ok: false, error: said };
  }
}

// The line that names the changelog's state, taken from what `tools/land.mjs --check` printed: its file line when
// it has one ("CHANGELOG.md is current" or "CHANGELOG.md is stale - it would add v1.2.3"), and its first line when
// it refused before naming the file. Pure, so the reading is pinned without running a repository.
export function changelogLine(text) {
  const lines = String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const named = lines.find((line) => /CHANGELOG\.md is (current|stale)/.test(line));
  return plainDash((named || lines[0] || "").replace(/^(?:land|changelog):\s*/, ""));
}

// The changelog, judged by the tool that owns the judgement: tools/land.mjs --check renders in memory and writes
// nothing, so the landing's own gate and this judge answer from one implementation and cannot disagree about the
// same history. A failure is the tool's sentence and its exit code, never a stack trace.
function judgeChangelog(primary) {
  try {
    const out = run(process.execPath, [path.join(primary, "tools", "land.mjs"), "--check", "--no-fetch"], {
      cwd: primary,
      timeout: 600000,
    });
    return { ok: true, count: releaseCount(out), line: changelogLine(out) };
  } catch (e) {
    const text = `${e.stdout || ""}\n${e.stderr || ""}`;
    return { ok: false, count: null, line: changelogLine(text) || failureLine(e) };
  }
}

// The primary checkout: `git worktree list` names it first, always, from whichever tree asks. A linked tree
// renders its own branch's shas, so the render has to happen there, not here.
export function primaryCheckout(root) {
  const out = git(root, ["worktree", "list", "--porcelain"]);
  const first = out.split("\n").find((line) => line.startsWith("worktree "));
  if (!first) throw new Error("git did not name a primary checkout");
  return first.slice("worktree ".length).trim();
}

export function trackedChanges(root) {
  const lines = git(root, ["status", "--porcelain", "-uno"]).split("\n").filter(Boolean);
  return { count: lines.length, lines };
}

// The salvage fold this landing would make, read from the branch's own commits: `{folds, alone, merges}`. Pure over
// the range, so `--check` can report it without writing anything.
function readSalvagePlan(root, baseRef, tipCommit) {
  if (!tipCommit) return { folds: [], alone: [], merges: [] };
  return salvageFoldPlan(branchCommits(root, baseRef, tipCommit));
}

// ---------- the CLI ----------

const USAGE = [
  "node tools/land-pr.mjs [<pr>] [--base main] [--remote origin] [--check] [--squash] [--no-fetch] [--gh-script <file>]",
  "  land and render in one step: merge the PR (--rebase --admin, or --squash --admin with --squash), fast-forward",
  "  the primary checkout, move the release's tag onto the commit the merge produced, render CHANGELOG.md at the merged tip through",
  "  tools/land.mjs's incremental path, and confirm the check.",
  "  <pr>        the pull request number or URL; omit it for the pull request of the current branch",
  "  --check     judge only: read the PR, GitHub's mergeable/mergeStateStatus, the primary checkout and the",
  "              changelog, and say what the landing's record is - done when the merge is carried and the render is",
  "              current, not done when the render is owed. Touch nothing",
  "  --base      the base branch this landing lands (default main)",
];

function ghRunner(opt) {
  if (!opt.gh) return (args) => run("gh", args);
  return (args) => run(process.execPath, [opt.gh, ...args]);
}

function ghView(gh, pr) {
  const args = [
    "pr",
    "view",
    ...(pr ? [String(pr)] : []),
    "--json",
    "number,url,state,mergeCommit,baseRefName,headRefName,headRefOid,mergeable,mergeStateStatus",
  ];
  return readPullRequest(gh(args));
}

// The merge this process has already made, or null. Set the moment the PR reads MERGED, and read by the CLI's
// last-resort handler below: BEFORE a merge a stack trace is the honest report, and AFTER one it is the report that
// leaves an operator unable to tell a good landing from a broken one.
let landedMerge = null;

function main(argv) {
  let opt;
  try {
    opt = parseArgs(argv);
  } catch (e) {
    console.error(`land-pr: ${e.message}`);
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
    console.error("land-pr: not inside a git repository");
    return 2;
  }

  const base = opt.base || "main";
  let primary;
  try {
    primary = primaryCheckout(root);
  } catch (e) {
    console.error(`land-pr: ${e.message}`);
    return 2;
  }

  const remotes = (gitOk(primary, ["remote"]) || "").split("\n").filter(Boolean);
  const remote = opt.remote || (remotes.includes("origin") ? "origin" : remotes[0] || null);
  if (!remote) {
    console.error("land-pr: this clone carries no remote - a landing is a merge on a host, and there is none to land on");
    return 2;
  }
  const baseRef = `${remote}/${base}`;

  if (opt.fetch) {
    try {
      git(primary, ["fetch", "--prune", remote, base]);
    } catch (e) {
      console.error(`land-pr: could not fetch ${remote} - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}`);
      return 2;
    }
  }

  const gh = ghRunner(opt);
  let pr;
  try {
    pr = ghView(gh, opt.pr);
  } catch (e) {
    console.error(`land-pr: gh could not read the pull request - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}`);
    return 2;
  }

  const primaryBranch = gitOk(primary, ["symbolic-ref", "--short", "-q", "HEAD"]);
  // The tree proof's comparanda, read BEFORE anything moves: the PR's head sha when this clone carries it, its
  // remote-tracking ref when the branch was fetched rather than checked out, and the tip of the tree the landing
  // runs in only when that tree IS the PR's head. A landing run from the primary checkout would otherwise read the
  // fast-forwarded tip as "the branch" and prove nothing. Null means the head is not here at all, which a re-run for
  // an already-merged PR has to say rather than fail.
  const branchName = gitOk(root, ["symbolic-ref", "--short", "-q", "HEAD"]);
  const headRef = pr.head ? `refs/remotes/${remote}/${pr.head}` : null;
  const readTip = () =>
    pr.headCommit && gitHas(root, `${pr.headCommit}^{commit}`)
      ? pr.headCommit
      : headRef && gitHas(root, `${headRef}^{commit}`)
        ? git(root, ["rev-parse", headRef])
        : branchName && pr.head && branchName === pr.head
          ? git(root, ["rev-parse", "HEAD"])
          : null;
  let tipCommit = readTip();
  let tipTree = tipCommit ? gitOk(root, ["rev-parse", `${tipCommit}^{tree}`]) : null;
  const { count: tracked, lines: dirtyLines } = trackedChanges(primary);
  const remoteKnown = Boolean(gitOk(primary, ["rev-parse", "--verify", "--quiet", baseRef]));
  const ahead = remoteKnown ? Number(git(primary, ["rev-list", "--count", `${baseRef}..HEAD`]) || 0) : 0;
  const behind = remoteKnown ? Number(git(primary, ["rev-list", "--count", `HEAD..${baseRef}`]) || 0) : 0;

  let plan = landPrPlan({ pr, base, primaryBranch, tracked, ahead, behind, dirtyLines, method: opt.method });

  // The number, read the way the bump tool reads it: the branch's declared version against the base's, now. A
  // branch whose bump is not above the base is landing after the base took its number; merging it would carry the
  // change with no bump of its own, which is the race this re-check exists to catch.
  const baseVersion = versionFromRef(primary, baseRef);
  const branchVersion = tipCommit ? versionFromRef(root, tipCommit) : null;
  const tagRead = remoteVersionTags(primary, remote);
  const cutBase = tipCommit ? gitOk(root, ["merge-base", tipCommit, baseRef]) : null;
  const cutVersion = cutBase ? versionFromRef(root, cutBase) : null;
  const bump = landingBump({
    branchVersion,
    baseVersion,
    tags: tagRead.versions,
    level: cutVersion && branchVersion ? inferLevel(branchVersion, cutVersion) : null,
    baseRef,
  });

  let salvage = readSalvagePlan(root, baseRef, tipCommit);

  if (opt.check) {
    const read = mergeRead(pr);
    console.log(
      `land-pr: PR #${pr.number} reads ${pr.state || "unknown"}${pr.mergeCommit ? ` at ${pr.mergeCommit.slice(0, 7)}` : ""}, mergeable ${read.mergeable}, mergeStateStatus ${read.mergeStateStatus}`,
    );
    console.log(`land-pr: primary checkout ${primary} is on ${primaryBranch || "a detached HEAD"}, ${ahead} ahead and ${behind} behind ${baseRef}`);
    if (plan.action === "refuse") {
      console.log(`land-pr: refused - ${plan.why}`);
      if (tagRead.note) console.log(`land-pr: ${tagRead.note}`);
      return 1;
    }
    if (tagRead.note) console.log(`land-pr: ${tagRead.note}`);

    // THE NUMBER. A MERGED pull request has already spent its number: the "move" the landing would have made is the
    // record of what it did, never a step still owed, so it must not read as one here. Only an unmerged PR is told
    // that its number would move.
    if (bump.action === "move" && pr.merged) {
      console.log(`land-pr: the branch's number ${bump.from} is already on ${baseRef} - the landing spent it, so there is nothing to move`);
    } else if (bump.action === "move") {
      console.log(`land-pr: ${bump.why} (--check writes nothing)`);
    } else if (bump.action === "unknown") {
      console.log(`land-pr: the number was not judged - ${bump.why}`);
    }

    // THE SALVAGE FOLD, reported but never written: `--check` reads the branch's own commits and says what the
    // landing would do about a machine subject, so the repair is visible before anything is pushed.
    if (salvage.folds.length) {
      console.log(`land-pr: would fold ${foldSentence(salvage.folds)} so no salvage subject reaches ${base} (--check writes nothing)`);
    } else if (salvage.alone.length || salvage.merges.length) {
      const odd = salvage.alone.length ? salvage.alone[0] : salvage.merges[0];
      console.log(
        `land-pr: the salvage commit ${short(odd.sha)} ${salvage.alone.length ? "has nothing after it" : "is a merge"}, so it would be landed with --squash --admin rather than folded (--check writes nothing)`,
      );
    }

    // THE RENDER, judged on the tree the landing renders in. This is the state a landing leaves behind, so it is the
    // half of the verdict that can tell a finished landing from one whose render is still owed: a MERGED PR whose
    // checkout carries the merge and whose changelog is current is DONE and reads clean, and a MERGED PR whose file
    // is not current fails the check by name. Before the merge the file is expected to lag (the landing renders it
    // at the merged tip), so there it is reported and does not fail anything.
    const render = judgeChangelog(primary);
    const renderLine = render.ok
      ? `land-pr: the changelog is current${render.count === null ? "" : ` - ${render.count} releases`}`
      : `land-pr: the changelog is not current - ${render.line}`;
    if (pr.merged && !render.ok) console.error(renderLine);
    else console.log(renderLine);

    if (!pr.merged) {
      console.log(`land-pr: would proceed - ${plan.why}`);
      return 0;
    }
    const owed = [];
    if (behind > 0) owed.push(`the checkout is ${behind} commit${behind === 1 ? "" : "s"} behind ${baseRef}, so the fast-forward is owed`);
    if (!render.ok) owed.push("the render is owed");
    if (owed.length) {
      console.error(
        `land-pr: not done - PR #${pr.number} is MERGED${pr.mergeCommit ? ` at ${pr.mergeCommit.slice(0, 7)}` : ""}, but ${owed.join("; ")}; run npm run land:pr to finish it`,
      );
      return 1;
    }
    console.log(
      `land-pr: done - PR #${pr.number} is MERGED${pr.mergeCommit ? ` at ${pr.mergeCommit.slice(0, 7)}` : ""}, the checkout carries it and the changelog is current; nothing is left to land`,
    );
    return 0;
  }

  if (plan.action === "refuse") {
    console.error(`land-pr: refused - ${plan.why}`);
    return 1;
  }

  // The re-check acted on, before anything is merged: the number is moved on the branch's own tip and pushed, and
  // then the PR is read again - the head sha moved with the push, and GitHub recomputes mergeability. A re-run
  // finds the branch above the base and carries it, so this is idempotent.
  if (bump.action === "move") {
    if (tagRead.note) console.log(`land-pr: ${tagRead.note}`);
    if (pr.merged) {
      console.log(
        `land-pr: PR #${pr.number} is already MERGED, so the number cannot move - its bump (${bump.from}) is already ` +
          `on ${baseRef}; the tag and the render still run, and the changelog will name this landing under ${baseRef}'s number`,
      );
    } else if (!pr.head || branchName !== pr.head) {
      console.error(
        `land-pr: refused - ${bump.why}; this tree is on ${branchName || "a detached HEAD"}, not ${pr.head || "the PR's branch"}, ` +
          "so the number cannot be written and pushed from here - run this from the PR's own tree",
      );
      return 1;
    } else {
      const moved = moveBranchBump({ root, to: bump.to, remote, branch: pr.head });
      if (!moved.ok) {
        console.error(`land-pr: refused - ${bump.why}; the number could not be moved - ${moved.error}`);
        return 1;
      }
      console.log(
        `land-pr: the bump PR #${pr.number} carried (${bump.from}) is already on ${baseRef} (${bump.baseVersion}) - ` +
          `the merge would re-create it as a no-op, so the number moved to ${bump.to} (commit ${short(moved.sha)} pushed to ${pr.head})`,
      );
      try {
        pr = ghView(gh, String(pr.number));
      } catch (e) {
        console.error(
          `land-pr: the number moved to ${bump.to} and was pushed, but gh could not read the PR back - ` +
            `${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}; nothing was merged`,
        );
        return 1;
      }
      // The head is the commit that was just pushed: no re-read can be fresher, and GitHub's own view of it is
      // the merge's business.
      tipCommit = moved.sha;
      tipTree = tipCommit ? gitOk(root, ["rev-parse", `${tipCommit}^{tree}`]) : null;
      plan = landPrPlan({ pr, base, primaryBranch, tracked, ahead, behind, dirtyLines, method: opt.method });
      if (plan.action === "refuse") {
        console.error(`land-pr: the number moved to ${bump.to} and was pushed, but the landing stopped - ${plan.why}`);
        return 1;
      }
    }
  }

  // The bump move may have put a commit on top of the branch, so the range the fold reads is read again here:
  // a salvage commit that was the tip is no longer one once the number has moved above it.
  salvage = readSalvagePlan(root, baseRef, tipCommit);

  let mergedVia = null;
  // THE SALVAGE FOLD. One commit of machine provenance must not land as its own commit: it is folded into the
  // commit that follows it, on the branch, before the merge. The routes that cannot fold here all squash instead,
  // which collapses the branch to one commit and keeps the subject off the base just the same: an explicit
  // --squash route already does that, a salvage commit with no successor (or a salvage merge) cannot be dropped,
  // and a landing run from a tree that is not the PR's branch cannot write and push the rewrite.
  const useSquash = () => {
    console.log(`land-pr: landing with --squash --admin instead, so the branch lands as one commit and no salvage subject reaches ${base}`);
    opt.method = "squash";
    plan = landPrPlan({ pr, base, primaryBranch, tracked, ahead, behind, dirtyLines, method: opt.method });
  };
  if (salvage.folds.length || salvage.alone.length || salvage.merges.length) {
    if (pr.merged) {
      console.log(
        `land-pr: PR #${pr.number} is already MERGED, so a salvage commit it carried cannot be folded out of ${base} - the changelog's own filter keeps it out of the release`,
      );
    } else if (opt.method === "squash") {
      console.log(`land-pr: the squash route collapses the branch into one commit, so no salvage subject reaches ${base} - nothing to fold`);
    } else if (salvage.alone.length || salvage.merges.length) {
      const odd = salvage.alone.length ? salvage.alone[0] : salvage.merges[0];
      console.log(
        `land-pr: the salvage commit ${short(odd.sha)} ${salvage.alone.length ? "has nothing after it to be folded into" : "is a merge commit, so folding it would drop a parent"}`,
      );
      useSquash();
    } else if (!pr.head || branchName !== pr.head) {
      console.log(
        `land-pr: this tree is on ${branchName || "a detached HEAD"}, not ${pr.head || "the PR's branch"}, so the fold cannot be written and pushed from here`,
      );
      useSquash();
    } else {
      const folded = foldSalvage({ root, baseRef, tipCommit, branch: pr.head, remote, folds: salvage.folds });
      if (!folded.ok) {
        console.error(`land-pr: refused - the salvage commit could not be folded - ${folded.error}`);
        return 1;
      }
      console.log(`land-pr: folded ${foldSentence(salvage.folds)} (the tip's tree is unchanged at ${short(folded.tree)})`);
      console.log(`land-pr: the branch ${pr.head} was rewritten ${short(folded.before)} -> ${short(folded.sha)} and force-pushed to ${remote}`);
      // The head this run now lands is the folded tip - no re-read can be fresher, and the tree proof below reads
      // the tree that tip carries.
      tipCommit = folded.sha;
      tipTree = gitOk(root, ["rev-parse", `${tipCommit}^{tree}`]);
      try {
        pr = ghView(gh, String(pr.number));
      } catch (e) {
        console.error(
          `land-pr: the fold was pushed, but gh could not read the PR back - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}; nothing was merged`,
        );
        return 1;
      }
      plan = landPrPlan({ pr, base, primaryBranch, tracked, ahead, behind, dirtyLines, method: opt.method });
      if (plan.action === "refuse") {
        console.error(`land-pr: the fold was pushed, but the landing stopped - ${plan.why}`);
        return 1;
      }
    }
  }

  if (plan.action === "merge") {
    if (opt.method === "squash") {
      // The route the landing prompt names. A squash has no refused-then-fallback shape: it is the mode the reader
      // asked for, so a refusal is reported as a refusal and nothing is retried behind their back.
      try {
        gh(["pr", "merge", String(pr.number), "--squash", "--admin"]);
        mergedVia = "squash";
      } catch (e) {
        const said = String((e.stderr || e.message || "").trim().split("\n").filter(Boolean).slice(-1)[0] || "unknown error");
        console.error(`land-pr: the squash merge was refused - ${said}`);
        console.error("land-pr: nothing was fast-forwarded and nothing was rendered; the tip is unchanged and the render is still owed.");
        return 1;
      }
    } else {
      try {
        gh(["pr", "merge", String(pr.number), "--rebase", "--admin"]);
        mergedVia = "rebase";
      } catch (e) {
        const said = String((e.stderr || e.message || "").trim().split("\n").filter(Boolean).slice(-1)[0] || "unknown error");
        if (!rebaseRefused(said)) {
          console.error(`land-pr: the merge was refused - ${said}`);
          console.error("land-pr: nothing was fast-forwarded and nothing was rendered; the tip is unchanged and the render is still owed.");
          return 1;
        }
        console.log(`land-pr: GitHub refused the rebase merge - ${said}`);
        // A merge that took anyway (a racing landing, or an error after the merge) reads MERGED here, and a squash
        // would then be refused as already merged. Ask before falling back.
        let now = null;
        try {
          now = ghView(gh, String(pr.number));
        } catch {
          now = null;
        }
        if (now && now.merged) {
          mergedVia = "rebase";
        } else {
          console.log(
            "land-pr: falling back to --squash --admin - GitHub squashes the branch into one commit, and the merged tree is proved against the branch tip below",
          );
          try {
            gh(["pr", "merge", String(pr.number), "--squash", "--admin"]);
            mergedVia = "squash";
          } catch (e2) {
            console.error(`land-pr: the squash merge was refused too - ${String((e2.stderr || e2.message || "").trim().split("\n").slice(-2).join(" ") || "unknown error")}`);
            console.error("land-pr: nothing was fast-forwarded and nothing was rendered; the tip is unchanged and the render is still owed.");
            return 1;
          }
        }
      }
    }
    try {
      pr = ghView(gh, String(pr.number));
    } catch (e) {
      console.error(`land-pr: the merge returned, but gh could not read the PR back - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}`);
      return 1;
    }
    if (!pr.merged || !pr.mergeCommit) {
      console.error(`land-pr: PR #${pr.number} reads ${pr.state || "unknown"} after the merge, with no merge commit - the landing did not take, and nothing was rendered`);
      return 1;
    }
  }

  const mergeCommit = pr.mergeCommit || null;
  landedMerge = mergeCommit;
  console.log(`land-pr: PR #${pr.number} is MERGED${mergeCommit ? ` - merge commit ${mergeCommit.slice(0, 7)}` : ""}${mergedVia === "squash" ? " via squash" : ""}`);

  // The fetch that makes the fast-forward a move to the MERGED tip: the merge the line above reports produced the
  // commit this fetch now sees. It happens before the tree proof, which needs the merged commit locally.
  const fetched = postMergeStep({ name: "the fetch of the merged tip", mergeCommit, stop: true }, () =>
    git(primary, ["fetch", "--prune", remote, base]),
  );
  if (!fetched.ok) return 1;

  // The proof that the merge carried the branch whole, made BEFORE the primary checkout moves. A rebase or a squash
  // re-creates the branch's content on a new commit, so tree equality is the only surviving evidence: the merged
  // tree is compared with the branch tip's, and with the tree of a merge between the base and that tip. A PROOF THAT
  // FAILS ONLY ON CHANGELOG.md is not a stopped landing: the render below rewrites that file from the merged
  // history, so the run carries on and repairs it. The tag move and the render are the steps that finish a landing,
  // and a single repairable file must not be able to strand them.
  const mergedTree = mergeCommit ? gitOk(primary, ["rev-parse", `${mergeCommit}^{tree}`]) : null;
  if (!tipCommit) {
    // A re-run for a PR merged by an earlier run has no branch commit to compare (a squash does not bring one, and
    // the head branch may be gone). Say that plainly: the tag and the render are still owed. A FRESH merge with no
    // tip is a landing nothing can vouch for, and is refused.
    if (plan.action === "merge") {
      console.error(`land-pr: the branch tip is not in this clone, so this landing cannot be proved - the PR reads MERGED at ${short(mergeCommit)}, but nothing was fast-forwarded or rendered`);
      return 1;
    }
    console.error(
      `land-pr: the PR head ${pr.headCommit ? short(pr.headCommit) : "(gh reported no sha)"} is not in this clone, so the merged tree cannot be proved against the branch tip - PR #${pr.number} reads MERGED at ${short(mergeCommit)}; the tag and the render still run`,
    );
  } else {
    const firstParent = mergeCommit ? gitOk(primary, ["rev-parse", `${mergeCommit}^1`]) : null;
    const expectedTree = firstParent ? gitOk(primary, ["merge-tree", "--write-tree", firstParent, tipCommit]) : null;
    const proof = verifyMergedTree({ mergedTree, tipTree, expectedTree, tipCommit, mergedCommit: mergeCommit, base: baseRef });
    const differs = proof.ok
      ? []
      : (gitOk(primary, ["diff", "--name-status", tipCommit, mergeCommit]) || "").split("\n").filter(Boolean);
    if (!proof.ok && !changelogOnlyDelta(differs)) {
      console.error(`land-pr: ${proof.why}`);
      for (const line of differs.slice(0, 5)) console.error(`  differs: ${line}`);
      console.error("land-pr: the merge HAS happened, but the landing did not carry the branch whole - nothing was fast-forwarded or rendered; inspect the merge before reporting it");
      return 1;
    }
    if (!proof.ok) {
      console.log(
        `land-pr: the merged tree ${short(mergedTree)} differs from the branch tip ${short(tipCommit)} only in CHANGELOG.md ` +
          `(${differs.map(plainDash).join("; ")}), which the render that follows rewrites from the merged history - the delta is repaired by this run, so the tag and the render still run`,
      );
    } else {
      console.log(`land-pr: ${proof.why}`);
    }
  }

  const fastForwarded = postMergeStep({ name: "the fast-forward", mergeCommit, stop: true }, () => {
    const before = git(primary, ["rev-parse", "HEAD"]);
    git(primary, ["merge", "--ff-only", baseRef]);
    return { before, after: git(primary, ["rev-parse", "HEAD"]) };
  });
  if (!fastForwarded.ok) return 1;
  const { before, after } = fastForwarded.value;
  console.log(`land-pr: ${primary} fast-forwarded ${before.slice(0, 7)} -> ${after.slice(0, 7)}`);
  if (mergeCommit && after !== mergeCommit) {
    console.log(
      `land-pr: note - ${baseRef} is at ${after.slice(0, 7)}, past the merge commit ${mergeCommit.slice(0, 7)}; ` +
        `the render is made at the tip, which names every release that landed before it`,
    );
  }

  // The anchor. A rebase merge re-creates the branch's bump commit, so the tag `version.mjs apply` put on the
  // branch names a sha main does not have - and `verify-version-tags` reads it as wrong-commit on origin the moment
  // the landing is called finished, which is how v1.66.6 was left on e0a2875 while main carried d11bb9bf. Moving it
  // here, before the render, is what makes the move part of the landing: the release is anchored where the gate
  // reads it even if the render that follows fails, and tools/land.mjs runs the same step when a landing is done
  // by hand. The tag is the one the tree just fast-forwarded to declares, and the commit is the walk's.
  const moveTag = () => moveReleaseTag({ root: primary, ref: "HEAD", remote, push: true });
  const sayTag = (res) => {
    for (const line of res.notes) console.log(`land-pr: ${line}`);
    if (!res.ok) console.error(`land-pr: the release tag did not move - ${res.error}`);
  };
  // The tag move is NOT a stopping step: tools/land.mjs runs the same move after its render, so a tag step that
  // throws here is reported and the render runs anyway. That is the order that keeps the anchor and the file both
  // reachable when one of the two steps is having a bad day.
  const anchored = postMergeStep({ name: "the release tag move", mergeCommit }, moveTag);
  let tag = anchored.ok ? anchored.value : { ok: false, error: anchored.error, notes: [], version: null, commit: null };
  if (anchored.ok) sayTag(tag);

  // The render. tools/land.mjs is the whole of it: the incremental path, one CHANGELOG.md commit, the docs-only
  // push, its own re-render proof. Run it here rather than reimplementing it, and echo what it said.
  const rendered = postMergeStep({ name: "the changelog render", mergeCommit, stop: true }, () =>
    run(process.execPath, [path.join(primary, "tools", "land.mjs"), "--no-fetch"], { cwd: primary, timeout: 600000 }),
  );
  if (!rendered.ok) return 1;
  const landOut = rendered.value;
  for (const line of landOut.split("\n").filter(Boolean)) console.log(`  ${line}`);

  // The check, in the check's own words: `changelog --check` against the tree that was just pushed.
  const checked = postMergeStep({ name: "the changelog check after the render was pushed", mergeCommit, stop: true }, () =>
    run(process.execPath, [path.join(primary, "tools", "changelog.mjs"), "--check"], { cwd: primary, timeout: 600000 }),
  );
  if (!checked.ok) return 1;
  const checkOut = checked.value;
  let count = releaseCount(checkOut);
  for (const line of checkOut.split("\n").filter(Boolean)) console.log(`  ${line}`);
  if (count === null) count = releaseCount(landOut);

  // tools/land.mjs runs the same step on the same tree, so a first attempt that lost its push may already have
  // been repaired by the render it just made. Ask again rather than reporting an anchor the second pass fixed.
  if (!tag.ok) {
    const retried = postMergeStep({ name: "the release tag move", mergeCommit }, moveTag);
    if (!retried.ok) return 1;
    tag = retried.value;
    sayTag(tag);
    if (!tag.ok) {
      console.error(
        `land-pr: the merge landed and the changelog is current, but the release tag does not name the merged commit - ${tag.error}`,
      );
      return 1;
    }
  }

  console.log(
    `land-pr: done - PR #${pr.number} landed${mergeCommit ? ` at ${mergeCommit.slice(0, 7)}` : ""}${mergedVia === "squash" ? " via squash" : ""}, ` +
      `changelog --check reads current${count === null ? "" : ` - ${count} releases`}` +
      (tag.version && tag.commit ? `, tag v${tag.version} at ${String(tag.commit).slice(0, 7)}` : ""),
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // The last resort, and the reason it exists: a landing that reached its merge must never end as a bare stack
  // trace. Every post-merge step already runs through postMergeStep, which reports one line naming the step; this
  // catches what is left (a fault in this file itself, or in a line added later) and reports the same way. Before
  // the merge the stack is printed, because there the trace is the honest report of a tool that did not run.
  process.on("uncaughtException", (e) => {
    if (!landedMerge) {
      console.error(e && e.stack ? e.stack : String(e));
      process.exit(1);
    }
    console.error(
      `land-pr: the landing stopped at an unexpected failure after the merge landed at ${short(landedMerge)} - ${failureLine(e)}; ` +
        "the merge cannot be undone, so run npm run land:pr again once the cause is fixed",
    );
    process.exit(1);
  });
  process.exit(main(process.argv.slice(2)));
}
