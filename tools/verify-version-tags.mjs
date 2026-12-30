#!/usr/bin/env node
// tools/verify-version-tags.mjs — a version bump with no tag fails this gate.
//
// WHY: the version anchors a build to a commit. A reader running an old tab (the board's config line says
// which build) can only ask "what changed between mine and now" if each number names a commit, and a
// CHANGELOG rendered between tags is only as truthful as the tags it reads. The walk in
// tools/release-history.mjs already knows where every version first appeared; this gate asks git whether a
// tag says the same thing.
//
// THE REMOTE IS THE TRUTH. A tag is a repository-wide claim, so the gate asks origin what it publishes
// (`git ls-remote --tags origin`) instead of asking this checkout's refs/tags. A clone whose tags were fetched
// before a landing re-created a bump commit keeps the old sha for every tag that landing moved; judging those refs
// reported six correct anchors as wrong-commit — a statement about the reader's checkout, not about the
// repository. The checkout's own tags are still read, and where one disagrees with origin it is reported as
// `stale-local`, a warning under its own label. With no origin remote (a fixture, an offline clone) the gate says
// so and judges the checkout, which is then the only source there is.
//
// THE COMMIT THAT CARRIES THE RELEASE, NOT THIS REF'S OWN TIP. This repository lands by rebase or squash, so the
// commit that declared a version on the branch is replaced by a new commit on main that declares the same number,
// and the release tag is put on the commit main carries. A branch that has merged main back then holds BOTH: its own
// pre-landing copy, which is the older declaration and therefore the one package.json's history reports first, and
// the landed commit the tag names. Judged against the branch's own history that reads as wrong-commit on a correct
// landing, and the same tree read PASS at main, so the red line only taught everyone to ignore the gate.
//
// The anchor is judged against the commit that CARRIES the number and against main: `anchorLandedByMain` is the
// whole rule, and it fires only when the tag's commit is on main, package.json at that commit declares this number,
// and the commit the ref's walk found first is one main never took. A tag on a commit main does not carry, a tag
// whose own commit declares a different number, and two commits main both carries are judged exactly as before, and
// the exempted anchors are printed by name so a pass never reads as "nothing was found".
//
// THE NUMBER THIS REF IS LANDING IS PENDING, NOT MISSING. The other half of the same window: a landing writes the
// number as its own commit BEFORE the merge and puts the tag on the commit main carries AFTER it, so between the push
// and the merge the branch's tip carries a number no tag anchors yet. `bumpPendingLanding` exempts that one number
// and nothing else: it is the number package.json at the ref's tip declares, its commit is one main never took, main
// has not reached it, and no tag names it anywhere. A number main has already reached stays `missing`, a ref that
// bumped past a number holds that lower one as a finding, and a caller that measured no main exempts nothing. Pending
// bumps are printed by name and carried in the JSON as `pending`.
//
// A TAG ANOTHER LANDING MOVED IS INHERITED, NOT THIS CHANGE'S FINDING. A branch is cut from main; a parallel landing
// then moves a tag, or lands a version the branch does not carry, before this branch is read. Compared against
// origin/main's TIP, that landing's tag reads as a finding this change added - measured twice on 2026-12-30 (v3.77.3
// and v3.78.0), and both times the branch had touched no tag. The same release read PASS at the tip because the tip
// contains the landing; only the comparison against the branch point was wrong, and the next worker to land would
// have been blamed for it. So every finding is compared with the MERGE BASE of this ref and main, never with main's
// tip: a version main gained after the merge base, or a tag now on a commit main gained after it, belongs to the
// landing that gained it. Those are printed as INHERITED with that landing's commit and subject, carried in the JSON
// as `inherited`, and fail nothing. What this branch actually did is still judged strictly: a tag on this branch's own
// commit (not in main's post-base range), a tag this branch deleted (the number is in its walk and no tag names it),
// a lightweight tag, and a pin that named the inherited shape all still fail, naming the tag and the commit.
//
// Six findings, five of them failures and one a warning:
//   missing       package.json's history first declared <version> at <sha>, and origin carries no v<version> tag.
//                 A tag that exists only in this checkout is named in the message: it was never pushed. The ONE shape
//                 that is not this finding: the number this ref is landing, written to package.json before the merge
//                 (tools/land-pr.mjs:553) and tagged after it, is PENDING and named as such - see THE NUMBER THIS REF
//                 IS LANDING, below.
//   wrong-commit  origin's tag resolves to another commit - the anchor points at the wrong history. The one shape
//                 that is NOT this finding: a landing re-created the bump commit, so the tag names the commit main
//                 carries while this ref's walk still finds its own pre-landing copy first. That anchor is judged
//                 against the commit that carries the number and against main, never against the tip the landing
//                 replaced (THE COMMIT THAT CARRIES THE RELEASE, below).
//   lightweight   origin's tag is at the right commit but carries no message; an annotated tag records the
//                 version, its date and a line of why, and survives a clone as an object of its own
//   orphan-tag    a v<major>.<minor>.<patch> tag names a version package.json never held - read at the commit
//                 the tag names, so the finding is about that commit and not about the ref's history. A tag for
//                 a version this ref has not carried yet, at a commit whose package.json DOES declare it, is a
//                 pre-landing anchor held by its branch and is not a finding: the branch carries the tag so this
//                 gate can read it, and the landing moves it onto the commit main carries.
//   off-main      a version tag whose commit is NOT AN ANCESTOR OF MAIN, and which a branch still holds. That is a
//                 claim no reader of main can follow: package.json at the tagged commit may declare the number,
//                 but the commit never landed, so the number cannot be released from it. The finding names the tag,
//                 its commit and the branch holding it. A tag no branch holds is a fossil of a rewritten history
//                 and stays a note (see `held`), because no commit can still be landed from it and a refusal
//                 nobody can act on is noise in every landing's gate.
//   stale-local   (warning, exit 0) this checkout's v<version> ref disagrees with origin's. The gate judged
//                 origin; the next `git fetch --tags --force` refreshes the checkout. Not an anchor defect:
//                 reporting it as wrong-commit is what hid six correct anchors behind a stale clone.
//   backwards     a commit's own patch replaces a higher version with a lower one (the version its patch REMOVED
//                 is compared with the one it wrote, when the walk recorded both; the ordered walk's neighbour is
//                 only the fallback). A number that goes backwards exists in the file's history and its tag may be
//                 right, but no reader could order the two releases - a hotfix to an older line is the honest
//                 shape, and the finding names it so a future decrease is still visible.
//
// PINS. A gate that fails every landing with the same historical findings is not a signal: a worker cannot tell
// the defect it caused from the ones history already carried. tools/version-tags-pins.json names a finding once, by
// kind, version, commit and (for a wrong anchor) the tag's own commit, and the gate still computes and prints it
// with that reason on every run. An entry is one of TWO things, and the file says which:
//
//   allowed  a fact about this history that a person has decided is not a defect - a number that went out as a
//            patch on an older line, or a tag main never carried and never can. It carries a written reason and
//            does not fail the gate. An `allowed` entry that reads as an instruction ("waiting on a tag write", a
//            `git tag ...` command) is refused: that is a defect wearing a decision's clothes.
//   repair   a defect whose fix is a command somebody still has to run. It FAILS the gate - exit 1 - and the
//            failure names the tag, the commit it points at and the command. A pin may never mean "this is broken
//            and I could not fix it" and pass; that is how eight unanchored releases sat in this history until a
//            render was refused for them.
//
// A pin that names no finding any more is a stale pin and fails, so the file can describe history and can never
// hide a new defect. A pin whose tag now resolves on main is stale for the same reason: the anchor it described
// was repaired, so the pin must go in the commit that repaired it. A file with any structural problem (an entry
// with no class, a repair entry with no command, a command that does not name its own tag) is exit 2: a gate that
// cannot read its own pins would judge fewer findings than it printed.
//
//   node tools/verify-version-tags.mjs                 check HEAD
//   node tools/verify-version-tags.mjs --ref <ref>     check another ref (a tag, a commit, origin/main)
//   node tools/verify-version-tags.mjs --main <ref>    the release branch a tag must be an ancestor of (origin/main
//                                                      when the checkout carries it, otherwise main)
//   node tools/verify-version-tags.mjs --json          one JSON object on stdout
//   node tools/verify-version-tags.mjs --limit <n>     how many findings to print (default 40; 0 = all)
//   node tools/verify-version-tags.mjs --pins <file>   read a different pin file (a fixture's own; a missing one
//                                                      given on the command line is exit 2, not a silent pass)
//   node tools/verify-version-tags.mjs --offline       judge this checkout's refs only; never read origin. The
//                                                      landing gate uses this: it reads refs, never the network
//
// Exit codes: 0 every unpinned bump is tagged and agrees with origin, every `repair` instruction is written, and
// every pin names a live finding; 1 an unpinned finding, a repair instruction, or a pin that names nothing (or
// whose tag is now on main); 2 the check could not run (including an origin that is configured but unreadable, a
// main that cannot be read, or a pin file that does not parse - a gate that cannot see the remote, the release
// branch or its own pins says so rather than passing).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { branchesHolding, commitsPresent, firstAppearances, offMainTags, parseVersionHistory, parseVersionTag, readReleaseHistory, readVersionsAtCommits, repoRoot } from "./release-history.mjs";

// ---------- the anchor: the commit that carries the release ----------
//
// A LANDING RE-CREATES THE BUMP COMMIT, and the anchor follows it onto main. This is the whole rule, in one place,
// so the finding and the note that explains it can never disagree:
//
//   the tag names a commit main carries;              (judged ancestry, never a guess)
//   package.json AT THAT COMMIT declares the number;  (a tag moved to a commit that carries something else is not this)
//   and the commit this ref's walk found first is one main never took - the pre-landing copy the landing replaced.
//
// Anything else keeps the strict rule: a tag on a commit main does not carry is still wrong-commit (and, when a
// branch holds it, an off-main claim), two commits main both carries are still compared against the first
// declaration, and a tag that is not annotated is still reported. With no measured main (a caller that did not ask)
// nothing is exempt: the gate says what it cannot see rather than passing it.
export function anchorLandedByMain(v, main) {
  if (!main || !main.commits || !v || !v.tag || !v.tag.commit) return false;
  if (v.tag.commit === v.sha) return false;
  if (v.tag.onMain !== true || v.tag.declares !== true) return false;
  return !main.commits.has(v.sha);
}

// ---------- the number this ref is landing: PENDING, not missing ----------
//
// THE OTHER HALF OF THE SAME WINDOW. A landing writes the number BEFORE it merges: tools/land-pr.mjs:553 reads the
// branch's version against the base, writes the next free one into package.json, commits that one-line write as its
// own commit and pushes it to the PR head - and the release tag is written after the merge, on the commit main
// carries (tools/release-tag.mjs). So between that push and the merge the branch's tip carries a number that no tag
// anchors yet, and the strict rule - an untagged number is `missing` - refused the landing that was in flight. It
// bit PR #1606 twice today: the worker's only way out was to merge main back in mid-landing, which is not a fix.
//
// The rule is the anchor rule's own shape, and it is narrow on purpose. A bump is PENDING only when every one of
// these holds, and anything else keeps the strict rule:
//
//   no tag names the number in this checkout or on origin   (an anchor, even a wrong one, is judged by the anchor rule)
//   main was measured, and package.json at main's commit declares a number   (a caller that did not measure main
//                                                                             exempts nothing)
//   the bump commit is one main never took                   (its number has not landed; a commit main carries is
//                                                             judged by the anchor rule, never here)
//   the number is ABOVE the one main declares                (a branch main has passed holds a spent number, which is
//                                                             a missing anchor and not a release in flight)
//   and it is the number this ref's own tree declares        (the release this landing will tag - not a number the
//                                                             branch bumped past on its way to it)
//
// "Any unpushed commit is pending" is refused by the third and fourth lines: a commit main never took is not enough,
// and the number has to be one main has not reached. Every pending bump is printed by name and carried in the JSON
// as `pending`, so a pass never reads as "nothing was found".
export function bumpPendingLanding(v, main, tip) {
  if (!v || v.tag) return false;
  if (!main || !main.commits || !main.version) return false;
  if (main.commits.has(v.sha)) return false;
  if (String(v.version) !== String(tip == null ? "" : tip)) return false;
  return versionAbove(v.version, main.version);
}

// One comparison, the shape this file already reads its own numbers with (the `backwards` check below splits the
// number the same way, and tools/version-number.mjs holds the canonical comparator for the landing tools). This file
// keeps the one import it has had - the walk - because a fixture that copies it copies those two files and nothing
// else, and a gate that cannot load is a gate that judged nothing.
function versionAbove(a, b) {
  const [x, y] = [String(a).split(".").map(Number), String(b).split(".").map(Number)];
  if (x.length !== 3 || y.length !== 3) return false;
  if (x.some(Number.isNaN) || y.some(Number.isNaN)) return false;
  return x[0] > y[0] || (x[0] === y[0] && (x[1] > y[1] || (x[1] === y[1] && x[2] > y[2])));
}

// ---------- the merge base: the branch point, never main's tip ----------
//
// The gate that runs before a landing compares a branch with origin/main. Main's tip contains every landing that
// happened after the branch was cut, so judging a tag against the tip turns the NEXT landing's tag into this
// branch's finding - twice on 2026-12-30. The two reads below give the comparison the only base that is about this
// branch: the merge base, and what main gained after it. Both are local refs (--offline reads no network) and both
// are bounded: the commit range is `mergeBase..main`, which is empty when the branch is at main's tip.
export function readMergeBase(root, ref, mainRef) {
  try {
    const sha = execFileSync("git", ["merge-base", ref, mainRef], {
      cwd: repoRoot(root),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 60000,
    }).trim();
    return /^[0-9a-f]{40,64}$/.test(sha) ? sha : null;
  } catch {
    return null; // no common history: the caller keeps the strict rule rather than guessing at a base
  }
}

// What main gained after the merge base, oldest first, and the version each commit's patch DECLARED there. A
// commit's TREE is not a declaration: every commit between two bumps carries the old number, so reading trees would
// report the merge base's own version as "gained" (measured here: 3.79.3, declared before the base, was read from a
// docs commit in the range). The patch walk records the version a commit WROTE, which is the landing's declaration;
// the merge base's number is filtered out for the same reason - a commit that rewrites package.json without moving
// the number declared nothing. `gained` maps a version to the first commit in the range that wrote it: the landing
// that released it, which is the name an inherited finding carries.
export function readPostBase(root, mergeBase, mainCommit) {
  if (!mergeBase || !mainCommit) return null;
  let raw;
  try {
    raw = execFileSync("git", ["log", "--format=%H%x1f%s", `${mergeBase}..${mainCommit}`], {
      cwd: repoRoot(root),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 120000,
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return null;
  }
  const commits = raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [sha = "", subject = ""] = line.split("\x1f");
      return { sha: sha.trim(), subject: subject.trim() };
    })
    .filter((c) => /^[0-9a-f]{40,64}$/.test(c.sha))
    .reverse(); // git prints newest first; the earliest commit in the range is the declaration
  const baseVersion = readVersionsAtCommits(root, [mergeBase]).get(mergeBase) || null;
  let patch;
  try {
    patch = execFileSync(
      "git",
      ["log", "-p", "--format=%x1e%H%x1f%ad%x1f%s", "--date=short", `${mergeBase}..${mainCommit}`, "--", "package.json"],
      { cwd: repoRoot(root), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 120000, maxBuffer: 64 * 1024 * 1024 },
    );
  } catch {
    patch = "";
  }
  const transitions = baseVersion ? parseVersionHistory(patch).filter((t) => t.version !== baseVersion) : [];
  const gained = new Map();
  for (const t of firstAppearances(transitions)) gained.set(t.version, { sha: t.sha, subject: t.subject });
  return {
    commit: mergeBase,
    commits,
    set: new Set(commits.map((c) => c.sha)),
    subjects: new Map(commits.map((c) => [c.sha, c.subject])),
    gained,
  };
}

// Is this finding another landing's tag move? Two shapes, both measured from the merge base and never from main's
// tip, and nothing wider:
//
//   tag-commit-after-base   the tag names a commit main gained after the merge base. A repair or a release moved it
//                           there; a tag on this branch's own commit is not in that range and keeps the strict rule.
//   version-landed-after-base  the number is one main gained after the merge base and this ref never carried, so the
//                           tag (or a lane's pre-landing copy of it) belongs to the landing that released the number.
//
// `ctx` is the measured base: { mergeBase, postBase (Set), gained (Map version -> {sha, subject}), subjects,
// refVersions (Set) }. A missing base returns null, so a caller that could not read one inherits nothing.
export function inheritedLanding({ version, tagCommit = null } = {}, ctx = {}) {
  if (!ctx || !ctx.mergeBase || !ctx.postBase) return null;
  const number = String(version == null ? "" : version);
  if (!/^\d+\.\d+\.\d+$/.test(number)) return null;
  const commit = tagCommit ? String(tagCommit) : "";
  const gained = ctx.gained && ctx.gained.get(number) ? ctx.gained.get(number) : null;
  const landing =
    gained ||
    (commit ? { sha: commit, subject: (ctx.subjects && ctx.subjects.get(commit)) || "" } : null);
  if (commit && ctx.postBase.has(commit)) {
    return { reason: "tag-commit-after-base", mergeBase: ctx.mergeBase, landing };
  }
  if (gained && ctx.refVersions && !ctx.refVersions.has(number)) {
    return { reason: "version-landed-after-base", mergeBase: ctx.mergeBase, landing: gained };
  }
  return null;
}

// The sentence an inherited finding is printed with. It names the tag, where the tag points, and the landing that
// moved it: a reader must be able to see that the finding belongs to another landing without running git.
export function inheritedLine(entry, mainRef = "main") {
  const at = String(entry.tagCommit || entry.sha || entry.commit || "").slice(0, 10);
  const landing = entry.inherited && entry.inherited.landing ? entry.inherited.landing : null;
  const landed =
    landing && landing.sha
      ? `${String(landing.sha).slice(0, 10)}${landing.subject ? ` (${landing.subject})` : ""}`
      : at;
  const base = entry.inherited && entry.inherited.mergeBase ? String(entry.inherited.mergeBase).slice(0, 10) : "";
  const held = entry.branches && entry.branches.length ? `, held by ${entry.branches.join(", ")}` : "";
  return (
    `v${entry.version} names ${at}${held} - the release landed on ${mainRef} at ${landed}, a commit ${mainRef} gained ` +
    `after this branch's merge base${base ? ` (${base})` : ""}; INHERITED from that landing, not this change's finding`
  );
}

// The gate's logic, separated from git and from the terminal so a test can drive every kind of finding
// without building a repository. `versions` is the first appearance of each number, oldest first; `transitions`
// is every change to the version line, which is where a number that went backwards shows up. `tag` is the anchor
// the gate judged - origin's, when origin was read - and `localTag` is only set in that mode: it is the checkout's
// ref, used to explain a finding and to raise `stale-local`, never to decide one. `tag.onMain` and `tag.branches`
// are the ancestry the caller measured (tools/release-history.mjs); when they are absent the gate does not claim
// to know, and says nothing about main rather than guessing. `main.version` is what package.json at main's commit
// declares and `tip` is what this ref's own tree declares: the two numbers bumpPendingLanding needs, and both are
// absent from a caller that did not measure them, which exempts nothing.
export function checkReleaseTags({ versions, transitions = versions, orphanTags = [], offMain = [], main = null, tip = null }) {
  const findings = [];
  let previous = null;
  for (const v of transitions) {
    // This commit's OWN transition, when the walk recorded the line its patch replaced: across a merge the
    // ordered walk's neighbour is a sibling lane, not this commit's parent. v1.76.12 was reported as a decrease
    // because the 1.76.13 bump commit (897dc66d, 09:51:13) was authored 26 seconds before this one (09:51:39) on
    // a lane cut from the same 1.76.11, so the walk listed it first - while this commit's own patch reads
    // 1.76.11 -> 1.76.12 and main's first-parent chain reads 1.76.11 -> 1.76.12 -> 1.76.13. The neighbour stays
    // the fallback for a commit whose patch shows no replaced line.
    const before = v.read != null ? v.read : previous ? previous.version : null;
    if (before) {
      const [a, b] = [before.split(".").map(Number), v.version.split(".").map(Number)];
      const backwards = b[0] < a[0] || (b[0] === a[0] && (b[1] < a[1] || (b[1] === a[1] && b[2] < a[2])));
      if (backwards) {
        findings.push({
          kind: "backwards",
          version: v.version,
          sha: v.sha,
          from: before,
          message: `package.json goes backwards: ${before} -> ${v.version} at ${v.sha.slice(0, 10)}`,
        });
      }
    }
    previous = v;
  }
  for (const v of versions) {
    const where = v.tag && v.tag.remote ? "origin" : "this checkout";
    if (!v.tag) {
      // The number this ref is landing, written by the landing before it merges: pending, not missing. The rule is
      // one function (bumpPendingLanding) and it is the same one the printout names, so the finding and the note
      // that explains its absence can never disagree.
      if (bumpPendingLanding(v, main, tip)) continue;
      findings.push({
        kind: "missing",
        version: v.version,
        sha: v.sha,
        date: v.date,
        subject: v.subject,
        message:
          `v${v.version} is not tagged - first declared at ${v.sha.slice(0, 10)} (${v.date}) ${v.subject}` +
          (v.localTag
            ? ` (this checkout's ${v.localTag.name} at ${String(v.localTag.commit).slice(0, 10)} is not on origin: git push origin ${v.localTag.name})`
            : ""),
      });
    } else if (v.tag.commit !== v.sha) {
      // The tag followed a landing onto the commit main carries, and this ref still holds the copy the landing
      // replaced. That is the correct anchor for this history, so it is not a finding - but the anchor still has to
      // be annotated, exactly like a held pre-landing one, or a message-less tag would ride the exemption.
      if (anchorLandedByMain(v, main)) {
        if (!v.tag.annotated) {
          findings.push({
            kind: "lightweight",
            version: v.version,
            sha: v.tag.commit,
            message: `v${v.version} is a lightweight tag on ${where} at ${String(v.tag.commit).slice(0, 10)}, the commit ${main.ref} carries - recreate it with git tag -a v${v.version} ${String(v.tag.commit).slice(0, 10)} -m "v${v.version}" and push --force`,
          });
        }
        continue;
      }
      findings.push({
        kind: "wrong-commit",
        version: v.version,
        sha: v.sha,
        tagCommit: v.tag.commit,
        branches: v.tag.branches || [],
        message:
          `v${v.version} points at ${String(v.tag.commit).slice(0, 10)} on ${where}, but ${v.version} first appeared at ${v.sha.slice(0, 10)}` +
          ancestry(v.tag) +
          (v.localTag && v.localTag.commit === v.sha
            ? ` - this checkout's tag already names that commit and was never pushed: git push --force origin v${v.version}`
            : ""),
      });
    } else if (!v.tag.annotated) {
      findings.push({
        kind: "lightweight",
        version: v.version,
        sha: v.sha,
        message: `v${v.version} is a lightweight tag on ${where} - recreate it with git tag -a v${v.version} ${v.sha.slice(0, 10)} -m "v${v.version}" and push --force`,
      });
    }
  }
  // The tags the walk cannot join. A tag a branch still holds and main never carried is the refusal this gate
  // exists for now: it names the tag, its commit and the branch, because either one can be the thing to move.
  const refused = new Map(offMain.filter((t) => !t.release && t.branches && t.branches.length).map((t) => [t.name, t]));
  for (const t of orphanTags) {
    const off = refused.get(t.name);
    if (off) {
      findings.push({
        kind: "off-main",
        version: t.version,
        sha: t.commit,
        branches: off.branches,
        message:
          `${t.name} points at ${String(t.commit).slice(0, 10)}, which is not an ancestor of main - the tag is held by ` +
          `${off.branches.join(", ")}; re-point it at the commit main carries, or delete it and name the branch that held it`,
      });
      continue;
    }
    // `declares` is what package.json at the tagged commit says (tools/release-history.mjs). A tag whose own
    // commit carries the number anchors a version this ref has not landed yet - held on a branch, not a false
    // claim. It is still a tag, so a message-less one is reported: held does not excuse a lightweight anchor.
    if (t.declares === true) {
      if (t.annotated === false) {
        findings.push({
          kind: "lightweight",
          version: t.version,
          sha: t.commit,
          message: `${t.name} is a lightweight tag at ${String(t.commit).slice(0, 10)} - recreate it with git tag -a ${t.name} ${String(t.commit).slice(0, 10)} -m "${t.name}"`,
        });
      }
      continue;
    }
    findings.push({
      kind: "orphan-tag",
      version: t.version,
      sha: t.commit,
      message: `${t.name} points at ${String(t.commit).slice(0, 10)}, where package.json does not declare ${t.version}`,
    });
  }
  return findings;
}

// The half-sentence a finding carries when the anchor's commit is not on main. Silent when the caller did not
// measure ancestry: a gate that does not know must not sound as if it does.
function ancestry(tag) {
  if (!tag || tag.onMain !== false) return "";
  const held = tag.branches && tag.branches.length ? `held by ${tag.branches.join(", ")}` : "no branch holds it";
  return ` - and ${String(tag.commit).slice(0, 10)} is not an ancestor of main (${held})`;
}

// `git ls-remote --tags` in one parse: a name appears twice when the tag is annotated — the tag object's sha
// first, then `refs/tags/<name>^{}` peeled to the commit it names. No peel line means the ref IS the commit, which
// is exactly what a lightweight tag is. The annotated flag therefore comes from the wire, not from this clone.
export function parseRemoteTags(text) {
  const tags = new Map();
  for (const line of String(text || "").split("\n")) {
    if (!line.trim()) continue;
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const sha = line.slice(0, tab).trim();
    const ref = line.slice(tab + 1).trim();
    if (!ref.startsWith("refs/tags/")) continue;
    const peeled = ref.endsWith("^{}");
    const name = ref.slice("refs/tags/".length).replace(/\^\{\}$/, "");
    if (!name || !sha) continue;
    const tag = tags.get(name) || { name, version: parseVersionTag(name), object: sha, commit: sha, annotated: false };
    if (peeled) {
      tag.annotated = true;
      tag.commit = sha;
    } else {
      tag.object = sha;
      if (!tag.annotated) tag.commit = sha;
    }
    tags.set(name, tag);
  }
  return tags;
}

// What origin publishes, or why it cannot be asked. `none` is a repository with no origin (a test fixture, an
// offline copy): the checkout is the only source and the gate says so. `error` is an origin that is configured but
// unreadable — that is exit 2, because the anchor cannot be judged and a PASS would be a statement about nothing.
export function readRemoteTags(root = process.cwd()) {
  const at = repoRoot(root);
  try {
    execFileSync("git", ["remote", "get-url", "origin"], { cwd: at, stdio: ["ignore", "ignore", "ignore"], timeout: 20000 });
  } catch {
    return { kind: "none", reason: "no origin remote" };
  }
  try {
    const raw = execFileSync("git", ["ls-remote", "--tags", "origin"], {
      cwd: at,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120000,
      maxBuffer: 32 * 1024 * 1024,
    });
    return { kind: "remote", source: "origin", tags: parseRemoteTags(raw) };
  } catch (e) {
    return { kind: "error", message: String(e.stderr || e.message).trim() };
  }
}

// Join each bump to the anchor origin publishes, and keep the checkout's own ref beside it. `remoteTags` null means
// the checkout is being judged (no origin): then `tag` is the local ref and there is nothing to call stale. A
// `stale-local` is raised only when origin's anchor is good — when origin is wrong the wrong-commit finding is the
// story, and telling a reader whose tag is the correct one to "refresh" would be backwards advice.
export function judgeAnchors({ versions, localTags = [], remoteTags = null }) {
  const local = new Map(localTags.filter((t) => t.version).map((t) => [t.name, t]));
  const remote = remoteTags ? new Map(remoteTags.filter((t) => t.version).map((t) => [t.name, t])) : null;
  const staleLocal = [];
  const judged = versions.map((v) => {
    const name = `v${v.version}`;
    const localTag = local.get(name) || null;
    const remoteTag = remote ? remote.get(name) || null : null;
    const tag = remote ? (remoteTag ? { ...remoteTag, remote: true } : null) : localTag;
    if (
      remote &&
      remoteTag &&
      remoteTag.commit === v.sha &&
      remoteTag.annotated &&
      localTag &&
      (localTag.commit !== remoteTag.commit || !localTag.annotated)
    ) {
      const disagreement =
        localTag.commit !== remoteTag.commit
          ? `this checkout has ${String(localTag.commit).slice(0, 10)}, origin has ${String(remoteTag.commit).slice(0, 10)}`
          : `this checkout's tag is lightweight, origin's is annotated at ${String(remoteTag.commit).slice(0, 10)}`;
      staleLocal.push({
        kind: "stale-local",
        version: v.version,
        name,
        sha: v.sha,
        local: localTag.commit,
        remote: remoteTag.commit,
        message: `${name}: ${disagreement} — the gate judged origin; refresh the checkout with git fetch --tags --force`,
      });
    }
    return { ...v, tag, localTag: remote ? localTag : null };
  });
  return { versions: judged, staleLocal };
}

// ---------- the pins: history that is named once, not silenced ----------
//
// The gate fails a landing for every finding the history carries, which is the right rule and a useless signal:
// fourteen findings on `main` before this file existed meant a worker could not tell the defect it caused from
// the ones already there. A pin is a WRITTEN decision about one finding - its kind, its number, the commit it is
// about, (for a wrong anchor) the commit the tag points at, and its class. It never removes the finding from the
// computation or from the output; an `allowed` pin keeps that one finding from failing the gate, and a `repair`
// pin does the opposite - it is an unfixed defect and it fails the gate, naming its own command. A pin that names
// no finding any more fails the gate itself, so the file can only describe history and can never hide a new
// defect behind a broad rule.
export const PINS_FILE = "tools/version-tags-pins.json";
export const PIN_KINDS = ["backwards", "missing", "wrong-commit", "lightweight", "orphan-tag", "off-main"];
// The two things an entry may be, and the only two. There is no third class for "known broken": an entry that
// needs a tag write is a repair, and a repair fails the build.
export const PIN_CLASSES = ["allowed", "repair"];
// An `allowed` entry is a written reason, never an instruction. This tripwire catches the sentence a repair entry
// used to carry ("Waiting on a tag write.", a `git tag ...` command) sitting in an entry whose class says allowed.
// It is deliberately narrow: the allowed reasons that describe a repair somebody already did ("its tag was
// re-pointed by the 2026-12-23 repair") must not trip it. The `class` field is the contract; this stops the
// plainest lie, it does not try to read English.
export const REPAIR_LANGUAGE =
  /\bgit tag\b|\bgit push\b|waiting (on|for) (a |the )?tag write|needs? (a |the )?tag write|tag write (is )?(needed|owed|required|pending)/i;
// ...and the one sentence that must NOT trip it: an allowed reason is entitled to say that no tag write is owed,
// which is the opposite of an instruction and the whole point of several entries here.
export const REPAIR_EXCUSE = /\bno tag write (is )?(needed|owed|required|pending)\b/gi;

// A finding's identity. `sha` is the commit the finding is about (the declaring commit for missing,
// wrong-commit and backwards; the tagged commit for lightweight, orphan-tag and off-main). A wrong anchor also
// names the commit the tag resolved to, so a tag moved onto a different wrong commit is a NEW finding rather
// than the pinned one riding along.
export function findingIdentity(f) {
  const tagCommit = f.kind === "wrong-commit" ? String(f.tagCommit || "") : "";
  return [f.kind, f.version, f.sha, tagCommit].join("|");
}

// The file, validated rather than trusted. Every problem is named with its index, and a caller that finds any
// problem must exit 2: a gate that cannot read its own pins would judge fewer findings than it printed.
export function parsePins(text, { file = PINS_FILE, requireClass = true } = {}) {
  const problems = [];
  let parsed;
  try {
    parsed = JSON.parse(String(text).replace(/^\uFEFF/, ""));
  } catch (e) {
    return { pins: [], problems: [`${file}: not JSON - ${e.message}`] };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { pins: [], problems: [`${file}: the file must be one JSON object with a "pins" array`] };
  }
  if (!Array.isArray(parsed.pins)) return { pins: [], problems: [`${file}: "pins" must be an array`] };
  const seen = new Set();
  const pins = [];
  parsed.pins.forEach((p, i) => {
    const at = `${file}: pins[${i}]`;
    if (!p || typeof p !== "object" || Array.isArray(p)) {
      problems.push(`${at} is not an object`);
      return;
    }
    const kind = String(p.kind || "");
    if (!PIN_KINDS.includes(kind)) {
      problems.push(`${at}: kind "${kind}" is not one of ${PIN_KINDS.join(", ")}`);
      return;
    }
    if (!/^\d+\.\d+\.\d+$/.test(String(p.version || ""))) {
      problems.push(`${at}: version must read <major>.<minor>.<patch>`);
      return;
    }
    if (!/^[0-9a-f]{40}$/.test(String(p.sha || ""))) {
      problems.push(`${at}: sha must be the full 40-character commit the finding is about`);
      return;
    }
    if (kind === "wrong-commit" && !/^[0-9a-f]{40}$/.test(String(p.tagCommit || ""))) {
      problems.push(`${at}: a wrong-commit pin must name the tagCommit it read, or a tag moved to another wrong commit would ride the same pin`);
      return;
    }
    // The class is what the file must say out loud. A v1 file is read by the landing gate, never by the gate a
    // person runs: an entry with no class that carries a `repair` command was an instruction then and is read as
    // one now, so comparing a branch with its base does not depend on the base's file being migrated first.
    const declared = p.class == null ? "" : String(p.class).trim();
    const cls = declared || (p.repair ? "repair" : "allowed");
    if (!PIN_CLASSES.includes(cls)) {
      problems.push(`${at}: class "${cls}" is not one of ${PIN_CLASSES.join(", ")}`);
      return;
    }
    if (requireClass && !declared) {
      problems.push(`${at}: every entry says class: allowed or repair - a pin may not leave "is this a defect" to the reader`);
      return;
    }
    if (requireClass && Number(parsed.version) !== 2) {
      problems.push(`${file}: must declare "version": 2 - the file where every entry says class: allowed or repair`);
      return;
    }
    const reason = String(p.reason || "").trim();
    if (reason.length < 24) {
      problems.push(`${at}: reason must say what the finding is and why it is pinned (one sentence at least)`);
      return;
    }
    const repair = p.repair == null ? null : String(p.repair).trim();
    if (cls === "repair") {
      if (!repair) {
        problems.push(`${at}: a repair entry must carry the command that fixes it (git tag ... && git push ...), or the build is red with nothing to run`);
        return;
      }
      if (!repair.includes(`v${p.version}`)) {
        problems.push(`${at}: the repair command must name v${p.version} - the tag it writes`);
        return;
      }
    } else if (repair) {
      problems.push(`${at}: an allowed entry cannot carry a repair command - that is a repair instruction, and a repair instruction fails the gate`);
      return;
    }
    const pin = {
      kind,
      version: String(p.version),
      sha: String(p.sha),
      tagCommit: kind === "wrong-commit" ? String(p.tagCommit) : "",
      class: cls,
      reason,
      repair: cls === "repair" ? repair : null,
      // An allowed entry that reads as an instruction is refused at judging, not here: the file parses, and the
      // gate says which entry it refuses and why, so the failure names the entry rather than the file.
      readsAsRepair: cls === "allowed" && REPAIR_LANGUAGE.test(reason.replace(REPAIR_EXCUSE, "")),
    };
    const id = findingIdentity(pin);
    if (seen.has(id)) {
      problems.push(`${at}: a second pin for the same finding (${id})`);
      return;
    }
    seen.add(id);
    pins.push(pin);
  });
  // A file with any problem yields NO pins at all, not the subset that happened to parse: a caller that judges
  // with half a pin file would pass findings it printed, and the one invariant worth enforcing here is that the
  // gate and the file agree or nothing is judged.
  return { pins: problems.length ? [] : pins, problems, note: parsed.note ? String(parsed.note) : null };
}

// Split what the gate computed into the findings a pin names and the ones nobody has named. An `allowed` pin
// passes its finding (printed with its reason); a `repair` pin, or an allowed entry whose reason reads as an
// instruction, is REFUSED and fails the gate with its command. A pin with no finding left is `stale`: the anchor it
// described was repaired, or the finding changed shape, and keeping it would hand the same permission to the next
// finding that looks the same.
export function applyPins(findings, pins) {
  const byId = new Map(pins.map((p) => [findingIdentity(p), p]));
  const matched = [];
  const live = [];
  for (const f of findings) {
    const pin = byId.get(findingIdentity(f));
    // The pin's own fields are the record (class, reason, repair); the finding's are the message. They agree on
    // kind, version, sha and tagCommit by construction - that is what identity means.
    if (pin) matched.push({ ...f, ...pin });
    else live.push(f);
  }
  const used = new Set(matched.map((m) => findingIdentity(m)));
  const stale = pins.filter((p) => !used.has(findingIdentity(p)));
  const refused = matched.filter((m) => m.class === "repair" || m.readsAsRepair);
  const pinned = matched.filter((m) => m.class !== "repair" && !m.readsAsRepair);
  return { live, pinned, refused, stale };
}

// The default file is optional - a fixture repository has no pins and nothing to pin - but a file named on the
// command line is a claim that it exists, so a missing one is a problem rather than an empty pin set.
export function readPins(root, file = PINS_FILE, { required = false } = {}) {
  const at = path.isAbsolute(file) ? file : path.join(root, file);
  let text;
  try {
    text = readFileSync(at, "utf8");
  } catch (e) {
    if (e.code === "ENOENT" && !required) return { pins: [], problems: [], missing: true };
    return { pins: [], problems: [`${file}: cannot be read - ${e.message}`], missing: false };
  }
  return { ...parsePins(text, { file }), missing: false };
}

// The same file as a REF carries it, read with that ref's own rules: a historical file had no class field, and its
// `repair` command was what said "instruction" then. The landing gate reads the base this way, so comparing a
// branch with its base never depends on the base having been migrated first. A ref that carries no such file is
// the same empty pin set a tree with no pins file has; a ref that cannot be read at all is a problem (exit 2).
export function readPinsAtRef(root, ref, file = PINS_FILE) {
  const at = repoRoot(root);
  let text;
  try {
    text = execFileSync("git", ["show", `${ref}:${file}`], {
      cwd: at,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 20000,
    });
  } catch (e) {
    let exists = true;
    try {
      execFileSync("git", ["cat-file", "-e", `${ref}:${file}`], { cwd: at, stdio: ["ignore", "ignore", "ignore"], timeout: 20000 });
    } catch {
      exists = false;
    }
    if (!exists) return { pins: [], problems: [], missing: true };
    return { pins: [], problems: [`${ref}:${file}: cannot be read - ${String(e.stderr || e.message).trim().split("\n")[0]}`], missing: false };
  }
  return { ...parsePins(text, { file: `${ref}:${file}`, requireClass: false }), missing: false };
}

function parseArgs(argv) {
  const opt = { ref: "HEAD", main: null, json: false, limit: 40, pins: PINS_FILE, pinsGiven: false, pinsFrom: null, offline: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--ref") opt.ref = String(argv[(i += 1)] || "HEAD");
    else if (a === "--main") opt.main = String(argv[(i += 1)] || "main");
    else if (a === "--json") opt.json = true;
    else if (a === "--limit") opt.limit = Math.max(0, Number(argv[(i += 1)]) || 0);
    else if (a === "--pins") {
      opt.pins = String(argv[(i += 1)] || "");
      opt.pinsGiven = true;
    } else if (a === "--pins-from") {
      // The pin file as ANOTHER REF carries it, read with that ref's own rules (a v1 file there had no class).
      // The landing gate compares a branch with its base, and must not read the branch's file twice.
      opt.pinsFrom = String(argv[(i += 1)] || "");
      opt.pinsGiven = true;
    } else if (a === "--offline") opt.offline = true;
    else if (a === "--help" || a === "-h") opt.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opt;
}

// The command that settles a finding, in one line, for the kinds where a tag write is the answer. A finding with no
// mechanical fix (a decrease, an orphan tag nobody can land) returns null: the gate prints no fix it cannot name.
export function repairHint(f) {
  const tag = `v${f.version}`;
  const short = String(f.sha || "").slice(0, 10);
  if (f.kind === "missing") return `git tag -a ${tag} ${short} -m "${tag}" && git push origin ${tag}`;
  if (f.kind === "lightweight") return `git tag -f -a ${tag} ${short} -m "${tag}" && git push --force origin ${tag}`;
  if (f.kind === "off-main") {
    return `git tag -f -a ${tag} <the commit main carries> -m "${tag}" && git push --force origin ${tag}   # or delete it: git push origin :refs/tags/${tag} and name the branch that held it`;
  }
  return null;
}

// The release branch. `origin/main` when the checkout has it: a landing gate compares a branch against what the
// REMOTE publishes, and a worktree's local `main` can sit several landings behind it - measured on this host while
// row 1685 was being fixed, local main read 3.79.6 and origin/main 3.80.0, and the two readings of one run judged
// different release branches. A checkout with no origin/main (a fixture, an offline clone) keeps `main`.
function resolveMainRef(root, given) {
  if (given) return given;
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", "origin/main^{commit}"], {
      cwd: repoRoot(root),
      stdio: ["ignore", "ignore", "ignore"],
      timeout: 20000,
    });
    return "origin/main";
  } catch {
    return "main";
  }
}

function main(argv) {
  let opt;
  try {
    opt = parseArgs(argv);
  } catch (e) {
    console.error(`version-tags: ${e.message}`);
    return 2;
  }
  if (opt.help) {
    console.log("node tools/verify-version-tags.mjs [--ref <ref>] [--main <ref>] [--json] [--limit <n>] [--pins <file>] [--pins-from <ref>] [--offline]");
    console.log("  --main defaults to origin/main when the checkout carries it, otherwise main: a landing is judged against");
    console.log("  what the remote publishes, not against a local main branch that may be several landings behind it.");
    console.log("  fails when a version bump in package.json's history has no annotated tag at its commit on origin,");
    console.log("  when a tag points at another commit, or when a number goes backwards - unless that exact finding is");
    console.log(`  pinned as class: allowed in ${PINS_FILE}, which is printed with its reason and does not fail. A pin of`);
    console.log("  class: repair is an unfixed defect: it fails, names its tag, its commit and its command, and so does a");
    console.log("  stale pin - so the file can describe history and can never record a defect and pass.");
    return 0;
  }

  const root = repoRoot(process.cwd());
  let history;
  const mainRef = resolveMainRef(root, opt.main);
  try {
    history = readReleaseHistory({ root, ref: opt.ref, mainRef });
  } catch (e) {
    console.error(`version-tags: could not read the history of ${opt.ref}: ${String(e.stderr || e.message).trim()}`);
    return 2;
  }
  // Ancestry is the second half of the anchor: a tag is only readable if main carries its commit, and a gate
  // that cannot see main must say so rather than pass every tag by. Fail closed, like an unreadable origin.
  if (!history.main) {
    console.error(`version-tags: could not read ${mainRef}, so a tag's ancestry cannot be judged - nothing was checked`);
    return 2;
  }

  const versions = history.versions;
  // An empty walk is not a pass: it means the pathspec, the ref or the checkout is wrong, and a gate that
  // certifies nothing while printing PASS is worse than one that is red.
  if (!versions.length) {
    console.error(`version-tags: no version history found at ${opt.ref} - package.json's log came back empty`);
    return 2;
  }

  // --offline is the landing path's reading: refs only, never the network. Same judgment, over this checkout's own
  // tags, and the run says which source it read - a landing gate that passed on a stale clone without saying so
  // would be the worse failure.
  const remote = opt.offline ? { kind: "none", reason: "offline: origin was not read" } : readRemoteTags(root);
  if (remote.kind === "error") {
    console.error(`version-tags: could not read origin's tags, so the anchor cannot be judged: ${remote.message}`);
    return 2;
  }
  const tagSource = remote.kind === "remote" ? "origin" : "checkout";
  const sourceTags = remote.kind === "remote" ? [...remote.tags.values()] : history.tags;
  const { versions: rawJudged, staleLocal } = judgeAnchors({
    versions,
    localTags: history.tags,
    remoteTags: remote.kind === "remote" ? sourceTags : null,
  });

  // What main carries, and which branch holds each tag main does not. `offMainTags` reads every tag once; the
  // judged anchors are joined to it by name, and an origin-only tag it did not see is measured here instead.
  const offMain = offMainTags(history, { root });
  const offByName = new Map(offMain.map((t) => [t.name, t]));
  const judged = rawJudged.map((v) => {
    if (!v.tag) return v;
    const onMain = history.main.commits.has(v.tag.commit);
    if (onMain) return { ...v, tag: { ...v.tag, onMain: true } };
    const known = offByName.get(v.tag.name);
    return { ...v, tag: { ...v.tag, onMain: false, branches: known ? known.branches : branchesHolding(root, v.tag.commit) } };
  });

  // What package.json AT THE TAGGED COMMIT says, for the handful of anchors whose commit is not the one this ref's
  // walk found first. That read is what tells a landing's re-created bump commit apart from a tag that simply names
  // the wrong commit, and it is one batched call over (usually) no spec at all.
  const retagged = judged.filter((v) => v.tag && v.tag.commit && v.tag.commit !== v.sha);
  const declaredAtTag = readVersionsAtCommits(root, retagged.map((v) => v.tag.commit));
  const anchored = judged.map((v) => {
    if (!v.tag || !v.tag.commit || v.tag.commit === v.sha) return v;
    if (!declaredAtTag.has(v.tag.commit)) return v;
    return { ...v, tag: { ...v.tag, declares: declaredAtTag.get(v.tag.commit) === v.version } };
  });
  // The two numbers the pending rule needs, in ONE batched read: what main has reached, and what number this ref's
  // own tree declares (the release the landing will write a tag for). Neither is in the walk, and the tip's number is
  // the file at the ref's commit, never the working tree's: an uncommitted bump is not in the push.
  const numbersAt = readVersionsAtCommits(root, [history.main.commit, history.commit]);
  const mainVersion = numbersAt.get(history.main.commit) || null;
  const tipVersion = numbersAt.get(history.commit) || null;
  // One object describes main, for both rules and for the printout, so nothing here can judge a different base than
  // the line it prints.
  const base = { ...history.main, version: mainVersion };
  // The anchors a landing carried onto main. Printed by name below: a pass that quietly stopped reading a pin, or an
  // anchor that stopped being judged, would read exactly like a clean history.
  const landed = anchored.filter((v) => anchorLandedByMain(v, base));
  // The number this ref is landing: written to package.json by the landing before the merge, tagged by the landing
  // after it. Named by the same function checkReleaseTags uses to keep it out of `findings`, never by a second rule.
  const pending = anchored.filter((v) => bumpPendingLanding(v, base, tipVersion));

  // The tags the walk cannot join: a live branch's pre-landing anchor, or a number no commit declares. Judged from
  // the same source as the anchors, so a tag this checkout never fetched is not silently held on nothing. Both
  // questions are asked in ONE call each: this list is about 140 tags on this history, and a spawn apiece cost 80
  // seconds of a gate that runs before every landing.
  const known = new Set(versions.map((v) => `v${v.version}`));
  const unjoined = sourceTags.filter((t) => t.version && !known.has(t.name));
  const present = commitsPresent(root, unjoined.map((t) => t.commit));
  const unreadTags = unjoined.filter((t) => !present.has(t.commit));
  const declaredAt = readVersionsAtCommits(root, unjoined.filter((t) => present.has(t.commit)).map((t) => t.commit));
  const orphanTags = unjoined
    .filter((t) => present.has(t.commit))
    .map((t) => ({ ...t, declares: declaredAt.get(t.commit) === t.version }));

  const refusedOffMain = offMain.filter((t) => !t.release && t.branches && t.branches.length && orphanTags.some((o) => o.name === t.name));
  // THE MERGE BASE, NOT MAIN'S TIP (row 1685). A branch is cut from main and a parallel landing moves a tag after
  // the cut; compared against main's TIP that landing's tag reads as this change's finding, and was measured twice on
  // 2026-12-30. The gate reads the branch point once and what main gained after it, and every finding about those
  // releases is INHERITED with the landing named, never counted as a failure. A tag on this branch's own commit is
  // not in main's post-base range and keeps the strict rule; a tag this branch deleted is a missing anchor, which has
  // no tag commit to inherit.
  const mergeBase = readMergeBase(root, history.commit, history.main.commit);
  const postBase = mergeBase ? readPostBase(root, mergeBase, history.main.commit) : null;
  const inheritance = {
    mergeBase,
    postBase: postBase ? postBase.set : null,
    gained: postBase ? postBase.gained : null,
    subjects: postBase ? postBase.subjects : null,
    refVersions: new Set(versions.map((v) => v.version)),
  };
  const computedFindings = checkReleaseTags({ ...history, versions: anchored, orphanTags, offMain, main: base, tip: tipVersion });
  const findings = [];
  const inherited = [];
  for (const f of computedFindings) {
    const tagCommit = f.kind === "wrong-commit" ? f.tagCommit : f.kind === "missing" ? null : f.sha;
    const moved = inheritedLanding({ version: f.version, tagCommit }, inheritance);
    if (moved) inherited.push({ ...f, inherited: moved });
    else findings.push(f);
  }
  const heldRaw = orphanTags.filter((t) => t.declares === true && !refusedOffMain.some((o) => o.name === t.name));
  const held = [];
  const inheritedHeld = [];
  for (const t of heldRaw) {
    const moved = inheritedLanding({ version: t.version, tagCommit: t.commit }, inheritance);
    if (moved) {
      inheritedHeld.push({ name: t.name, version: t.version, commit: t.commit, branches: t.branches, inherited: moved });
    } else {
      held.push(t);
    }
  }
  const first = versions[0];
  const last = versions[versions.length - 1];

  // Read the pins before printing anything: a file that does not parse is exit 2, because the gate would
  // otherwise print findings it had silently stopped counting.
  const pinsRead = opt.pinsFrom ? readPinsAtRef(root, opt.pinsFrom, opt.pins) : readPins(root, opt.pins, { required: opt.pinsGiven });
  if (pinsRead.problems.length) {
    for (const p of pinsRead.problems) console.error(`version-tags: ${p}`);
    console.error("version-tags: the pin file could not be read, so nothing was judged");
    return 2;
  }
  const { live, pinned, refused, stale: staleNamed } = applyPins(findings, pinsRead.pins);
  // A pin whose tag now resolves on main is stale whatever the finding did: the anchor it described was repaired,
  // so the pin has to go in the commit that repaired it. The message names the tag and the commit it reads now,
  // which is the sentence a reader needs to delete the right entry.
  const tagByName = new Map(sourceTags.map((t) => [t.name, t]));
  const repaired = new Map();
  for (const p of pinsRead.pins) {
    if (p.kind !== "missing" && p.kind !== "off-main") continue;
    const tag = tagByName.get(`v${p.version}`);
    if (!tag || !history.main.commits.has(tag.commit)) continue;
    repaired.set(
      findingIdentity(p),
      `its tag v${p.version} now resolves on main at ${String(tag.commit).slice(0, 10)} - the pin must be deleted in the commit that repaired the anchor`,
    );
  }
  const stale = staleNamed.map((p) => ({ ...p, staleWhy: repaired.get(findingIdentity(p)) || null }));
  const fails = live.length + refused.length + stale.length;

  if (opt.json) {
    console.log(JSON.stringify({
      ref: history.ref,
      commit: history.commit,
      main: { ref: history.main.ref, commit: history.main.commit, version: mainVersion },
      tagSource,
      offline: Boolean(opt.offline),
      versions: versions.length,
      from: first ? first.version : null,
      to: last ? last.version : null,
      // The anchors a landing carried onto main, and therefore the ones `findings` does not report: the tag names the
      // commit main carries, its own package.json declares the number, and the commit this ref's walk found first is
      // one main never took. Named here so a reader can see what the anchor was judged against, not just that it passed.
      landed: landed.map((v) => ({ name: `v${v.version}`, version: v.version, sha: v.sha, tagCommit: v.tag.commit })),
      // The number this ref is landing: package.json at its tip declares it, main has not reached it, and no tag
      // anchors it yet. `findings` does not report it, so it is named here - a pass that stopped reading it would
      // otherwise read exactly like a clean history, and a reader could not see what the gate had exempted.
      pending: pending.map((v) => ({ name: `v${v.version}`, version: v.version, sha: v.sha })),
      // Another landing's move, measured from the MERGE BASE and never from main's tip: these are printed with the
      // landing named and are NOT findings, so the landing gate never refuses a branch for a tag it did not move.
      // `all` below excludes them for the same reason; a branch's own tag on its own commit is not in the post-base
      // range and stays in `findings`.
      inherited: inherited.map((f) => ({
        kind: f.kind,
        version: f.version,
        sha: f.sha,
        tagCommit: f.tagCommit || null,
        branches: f.branches || [],
        message: f.message,
        inherited: f.inherited,
      })),
      inheritedHeld: inheritedHeld.map((t) => ({
        name: t.name,
        version: t.version,
        commit: t.commit,
        branches: t.branches || [],
        inherited: t.inherited,
      })),
      mergeBase: mergeBase
        ? { commit: mergeBase, commits: postBase ? postBase.commits.length : 0, releases: postBase ? postBase.gained.size : 0 }
        : null,
      // `findings` is what FAILS; `all` is every finding computed, pinned or not, by identity. The landing gate
      // reads the two refs' `all` sets to tell a defect this change introduced from one main already carries.
      findings: live,
      all: findings.map(findingIdentity),
      pinned,
      refused,
      stalePins: stale,
      pins: {
        file: opt.pinsFrom ? `${opt.pinsFrom}:${opt.pins}` : opt.pins,
        present: !pinsRead.missing,
        count: pinsRead.pins.length,
        entries: pinsRead.pins.map((p) => ({ identity: findingIdentity(p), class: p.class })),
      },
      staleLocal,
      offMain: offMain.map((t) => ({ name: t.name, commit: t.commit, release: t.release, branches: t.branches })),
      held: held.map((t) => ({ name: t.name, version: t.version, commit: t.commit })),
      unread: unreadTags.map((t) => ({ name: t.name, commit: t.commit })),
      ok: fails === 0,
    }, null, 2));
    return fails ? 1 : 0;
  }

  const tagged = anchored.filter((v) => v.tag && v.tag.annotated && (v.tag.commit === v.sha || anchorLandedByMain(v, base))).length;
  const pinsLabel = opt.pinsFrom ? `${opt.pinsFrom}:${opt.pins}` : opt.pins;
  const sourceLine =
    tagSource === "origin"
      ? "as origin publishes them"
      : opt.offline
        ? "(read from this checkout: --offline, origin was not read)"
        : "(read from this checkout: no origin remote)";
  // The count every inherited block below shares: findings about another landing's tag move, and the held tags that
  // are that same release. Both are named, neither is a failure.
  const inheritedAll = inherited.length + inheritedHeld.length;
  console.log(
    `version-tags: ${versions.length} version bump${versions.length === 1 ? "" : "s"} in package.json's history` +
      (first ? ` (v${first.version} .. v${last.version})` : "") +
      `, ${tagged} tagged and annotated at the commit that first declared them ` +
      (landed.length ? `or at the commit ${history.main.ref} carries for them ` : "") +
      sourceLine +
      `, against ${history.main.ref} at ${String(history.main.commit).slice(0, 10)}` +
      (pending.length ? `, and ${pending.length} naming the number this ref is landing (no tag yet, pending: named below)` : "") +
      (inheritedAll
        ? `, and ${inheritedAll} tag move${inheritedAll === 1 ? "" : "s"} inherited from landings that reached ${history.main.ref} after this branch's merge base (named below)`
        : ""),
  );
  if (landed.length) {
    const shown = landed.slice(0, 6).map((v) => `${"v"}${v.version}@${String(v.tag.commit).slice(0, 8)}`).join(", ");
    console.log(
      `  ${landed.length} anchor${landed.length === 1 ? "" : "s"} name${landed.length === 1 ? "s" : ""} the commit ` +
        `${history.main.ref} carries, not the copy ${opt.ref} still holds: ${shown}` +
        (landed.length > 6 ? `, and ${landed.length - 6} more` : "") +
        ` - a landing re-created ${landed.length === 1 ? "that bump commit" : "those bump commits"}, so the tag is ` +
        "judged against the commit that carries the number and against main, never against the tip the landing replaced",
    );
  }
  // The other half of the same window, named by number and commit: the branch wrote its number before the merge and
  // the tag is written after it, so this is the release in flight and not an anchor somebody forgot.
  if (pending.length) {
    const shown = pending.slice(0, 6).map((v) => `v${v.version}@${String(v.sha).slice(0, 8)}`).join(", ");
    console.log(
      `  ${pending.length} version bump${pending.length === 1 ? "" : "s"} name${pending.length === 1 ? "s" : ""} the number ` +
        `${opt.ref} is landing - ${history.main.ref} reads ${mainVersion} and has not reached it, and no tag anchors it ` +
        `yet: ${shown}` +
        (pending.length > 6 ? `, and ${pending.length - 6} more` : "") +
        " - PENDING, not missing: package.json at this ref's tip declares it, and the landing writes v<number> on the " +
        `commit ${history.main.ref} carries after the merge`,
    );
  }
  // A tag a landing moved after this branch was cut is another landing's claim, not this change's defect: named with
  // the landing that moved it, and never counted in `fails`. This is the shape the tip-based comparison used to
  // report as the branch's own (row 1685).
  if (mergeBase && inheritedAll) {
    console.log(
      `  ${inheritedAll} version-tag finding${inheritedAll === 1 ? "" : "s"} ${inheritedAll === 1 ? "is" : "are"} ` +
        `INHERITED from landings that reached ${history.main.ref} after this branch's merge base ` +
        `(${String(mergeBase).slice(0, 10)}) - a tag that moved between the base and the tip belongs to the landing ` +
        "that moved it, not to this change:",
    );
    for (const f of inherited) console.log(`  ${"inherited".padEnd(12)} ${inheritedLine(f, history.main.ref)}`);
    for (const t of inheritedHeld) console.log(`  ${"inherited".padEnd(12)} ${inheritedLine(t, history.main.ref)}`);
  }
  if (!mergeBase) {
    console.log(
      `  the merge base of ${opt.ref} and ${history.main.ref} could not be read - no tag move is treated as inherited, ` +
        "so every finding below is judged strictly against this ref's own history",
    );
  }
  if (refusedOffMain.length) {
    console.log(
      `  ${refusedOffMain.length} tag${refusedOffMain.length === 1 ? "" : "s"} name a version ${opt.ref} does not carry ` +
        "and are held by a branch, on a commit main never carried (a refusable claim, listed below): " +
        refusedOffMain.slice(0, 6).map((t) => `${t.name}@${String(t.commit).slice(0, 8)}`).join(", ") +
        (refusedOffMain.length > 6 ? `, and ${refusedOffMain.length - 6} more` : ""),
    );
  }
  if (held.length) {
    const shown = held.slice(0, 6).map((t) => `${t.name}@${String(t.commit).slice(0, 8)}`).join(", ");
    console.log(
      `  ${held.length} tag${held.length === 1 ? "" : "s"} name a version ${opt.ref} does not carry yet, ` +
        `each at a commit whose package.json declares it and that no branch still holds (a fossil of a rewritten ` +
        `history, not a claim somebody can land): ${shown}` +
        (held.length > 6 ? `, and ${held.length - 6} more` : ""),
    );
  }
  if (unreadTags.length) {
    const shown = unreadTags.slice(0, 6).map((t) => t.name).join(", ");
    console.log(
      `  ${unreadTags.length} tag${unreadTags.length === 1 ? "" : "s"} on ${tagSource === "origin" ? "origin" : "the checkout"} ` +
        `name a version ${opt.ref} does not carry and their commits are not fetched - not judged: ${shown}` +
        (unreadTags.length > 6 ? `, and ${unreadTags.length - 6} more` : ""),
    );
  }
  if (staleLocal.length) {
    const shown = opt.limit ? staleLocal.slice(0, opt.limit) : staleLocal;
    console.log(`  ${staleLocal.length} local tag${staleLocal.length === 1 ? "" : "s"} disagree with origin - a stale checkout, not an anchor defect:`);
    for (const s of shown) console.log(`  ${s.kind.padEnd(12)} ${s.message}`);
    if (shown.length < staleLocal.length) console.log(`  ... and ${staleLocal.length - shown.length} more (--limit 0 prints all)`);
  }
  // A repair instruction is a failure and it leads the output: the defect, the tag it is about, the commit and the
  // command that ends it. This is the block a pin used to print as "waiting on a tag write" and pass.
  if (refused.length) {
    console.log(
      `  ${refused.length} repair instruction${refused.length === 1 ? "" : "s"} in ${pinsLabel}: ` +
        "each names a tag write that is owed, so the build is red until it is run - an entry that says a tag write is needed is a refusal, not a pass.",
    );
    for (const p of refused) {
      console.log(`  ${"repair-pin".padEnd(12)} ${p.message}`);
      console.log(`  ${"".padEnd(12)} what it is: ${p.reason}`);
      if (p.class !== "repair") {
        console.log(`  ${"".padEnd(12)} refused: the entry says class: allowed but its reason is a repair instruction - classify it as repair and give the command, or repair the anchor`);
      }
      console.log(`  ${"".padEnd(12)} fix: ${p.repair || repairHint(p) || "repair the anchor, then delete this pin"}`);
    }
    console.log("");
  }
  // The history that is named rather than silenced. Every allowed pin is printed with the reason a reader can
  // disagree with, and the count is here so a green gate never reads as "nothing was found".
  if (pinned.length) {
    console.log(
      `  ${pinned.length} historical finding${pinned.length === 1 ? "" : "s"} ${pinned.length === 1 ? "is" : "are"} allowed by name in ${pinsLabel}: ` +
        "each is listed with the reason it is not a defect. A pin that names no finding, or whose tag is now on main, fails this gate.",
    );
    for (const p of pinned) {
      console.log(`  ${"allowed".padEnd(12)} ${p.message}`);
      console.log(`  ${"".padEnd(12)} why: ${p.reason}`);
    }
    console.log("");
  }
  if (stale.length) {
    for (const p of stale) {
      console.log(
        `  ${"stale-pin".padEnd(12)} ${p.kind} v${p.version} at ${p.sha.slice(0, 10)} is pinned in ${pinsLabel} and no finding matches it any more - ` +
          "remove the pin (the anchor it described was repaired) or correct its kind, commit or tag commit",
      );
      if (p.staleWhy) console.log(`  ${"".padEnd(12)} ${p.staleWhy}`);
    }
    console.log("");
  }
  if (live.length) {
    const shown = opt.limit ? live.slice(0, opt.limit) : live;
    for (const f of shown) {
      console.log(`  ${f.kind.padEnd(12)} ${f.message}`);
      const hint = repairHint(f);
      if (hint) console.log(`  ${"".padEnd(12)} fix: ${hint}`);
    }
    if (shown.length < live.length) console.log(`  ... and ${live.length - shown.length} more (--limit 0 prints all)`);
    console.log("");
    if (live.some((f) => f.kind === "missing")) {
      console.log("  A tag names a release: write it - annotated, with the version as its message - then re-render with npm run changelog.");
      console.log("");
    }
    if (refusedOffMain.length) {
      console.log("  A tag main never carried is settled one of two ways, and neither is silence:");
      console.log("    git tag -f -a <tag> <commit main carries> -m \"<tag>\" && git push --force origin <tag>");
      console.log("    git push origin :refs/tags/<tag> && git tag -d <tag>   # and name the branch that held it");
      console.log("");
    }
  }
  // A stale pin fails on its own: it is a permission for a finding that no longer exists, and leaving it would
  // hand the same permission to the next finding of that shape. A repair instruction fails because the defect it
  // names is not fixed, and the fix is the command printed with it. Nothing here can be waved through.
  if (fails) {
    console.log(
      `FAIL - ${fails} failure${fails === 1 ? "" : "s"} across ${versions.length} version bumps` +
        ` (${live.length} unfixed, ${refused.length} repair instruction${refused.length === 1 ? "" : "s"}, ` +
        `${stale.length} stale pin${stale.length === 1 ? "" : "s"})` +
        (pinned.length ? `, ${pinned.length} allowed by name and not counted here` : ""),
    );
    return 1;
  }
  console.log(
    (tagSource === "origin" ? "  every bump carries an annotated tag at its own commit on origin" : "  every bump carries an annotated tag at its own commit") +
      (landed.length ? ` or at the commit ${history.main.ref} carries for it` : "") +
      (pending.length ? ", or is the number this ref is landing and names no tag yet (named above)" : "") +
      `, every tag names a commit ${history.main.ref} carries, no v<version> tag points elsewhere, and no pin records an unfixed defect`,
  );
  if (pinned.length) {
    console.log(
      `  ${pinned.length} historical finding${pinned.length === 1 ? "" : "s"} ${pinned.length === 1 ? "is" : "are"} allowed by name in ${pinsLabel} and printed above - ` +
        "nothing unpinned remains, and a pin that stops naming a finding (or whose tag lands on main) will fail this gate",
    );
  }
  if (inheritedAll) {
    console.log(
      `  ${inheritedAll} tag move${inheritedAll === 1 ? "" : "s"} ${inheritedAll === 1 ? "is" : "are"} INHERITED from landings that reached ` +
        `${history.main.ref} after this branch's merge base and ${inheritedAll === 1 ? "is" : "are"} named above - not this change's, and not counted`,
    );
  }
  console.log("PASS");
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
