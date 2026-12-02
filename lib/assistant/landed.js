// Is a brief's work already on main? The one question a boot replay has to answer before it starts the brief a
// second time.
//
// The answer is patch-id / tree equality against the base branch, NEVER "ahead by N". A branch three commits ahead
// whose three commits were cherry-picked into main HAS landed, and a count calls it unlanded; a branch that never
// committed anything is 0 ahead and has NOT landed, and a count calls it landed. `git cherry` compares the patches
// main already holds (`-` lines) with the ones it does not (`+`), and the tree comparison covers the branch that was
// merged and then rebuilt on top of the same content. Only those two, plus the PR's own MERGED word, are evidence.
// The panel's child supervisor: every helper here carries a hard ceiling for its kind and is killed with
// its tree at the deadline, when its scope settles and on shutdown (lib/child-tree.js).
import { childExec } from "../child-tree.js";
import { notePathOf } from "../note-path.js";
import { ownTree } from "../own-tree.js";

const pexec = childExec;
const clean = (s) => String(s || "").replace(/\r/g, "").trim();

async function run(bin, args, cwd, timeout = 8_000) {
  try {
    const { stdout } = await pexec(bin, args, {
      cwd: cwd || undefined,
      encoding: "utf8",
      timeout,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "echo" },
    });
    return { ok: true, out: clean(stdout) };
  } catch (e) {
    return { ok: false, out: clean(e?.stdout || ""), error: clean(e?.stderr || e?.message || String(e)) };
  }
}

const gitOut = (cwd, args, timeout) => run("git", ["-C", cwd, ...args], null, timeout);

// The ref a tree's work lands on. origin/main first: it is what the board already judges a branch against, and a
// local main that has not been fetched is the wrong authority after a squash-merge on the remote.
export async function pickBase(tree) {
  if (!tree) return null;
  for (const ref of ["origin/main", "origin/master", "main", "master"]) {
    const r = await gitOut(tree, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    if (r.ok && r.out) return ref;
  }
  return null;
}

// The tree a replay would start the brief in. A record that names none, names one that no longer exists, or names
// a directory that is not a tree of its own (a `.worktrees/` husk the removal left behind, where git answers for
// the primary checkout) has nothing to replay: that is a skip, not a guess, because the alternative is cutting a
// NEW tree for old work — or starting the run in the reader's own checkout. See ../own-tree.js.
export async function treeOf(record = {}) {
  const t = String(record.tree || record.cwd || "").trim();
  if (!t) return null;
  const own = await ownTree(t);
  return own.ok ? own.dir : null;
}

// `pr` is `{ number, state }` from `mergedPr()` below, or null. It is passed in rather than looked up here so the
// decision has one shape whether the caller could reach `gh` or not.
export async function judgeLanded({ tree = null, branch = null, base = null, pr = null, timeout = 8_000 } = {}) {
  // A tree that EXISTS is not a tree that is still there (../own-tree.js). Judging a leftover directory through
  // git would read the PRIMARY checkout's branch instead of the brief's, so the question is asked here, before git.
  const own = await ownTree(tree, { timeout });
  if (!own.ok) return { landed: false, gone: true, why: own.why, branch: branch || null, base: null };
  const where = own.dir;

  const head = branch || (await gitOut(where, ["rev-parse", "--abbrev-ref", "HEAD"])).out || null;
  if (!head || head === "HEAD") return { landed: false, why: "its tree has no branch checked out", branch: head, base: null };

  const baseRef = base || (await pickBase(where));
  if (!baseRef) return { landed: false, why: `no base branch to compare ${head} with`, branch: head, base: null };

  const [branchTip, baseTip] = await Promise.all([
    gitOut(where, ["rev-parse", "--verify", "--quiet", `${head}^{commit}`], timeout),
    gitOut(where, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`], timeout),
  ]);
  if (!branchTip.ok || !baseTip.ok || !branchTip.out || !baseTip.out) {
    return { landed: false, why: `could not read ${!branchTip.ok ? head : baseRef}`, branch: head, base: baseRef };
  }

  // (1) The base's history already contains it.
  const ancestor = await gitOut(where, ["merge-base", "--is-ancestor", branchTip.out, baseTip.out], timeout);
  if (ancestor.ok) return { landed: true, why: `${head} is already in ${baseRef}`, branch: head, base: baseRef, evidence: "ancestor" };

  // (2) Same content, different commit: a branch merged and then rebuilt, or one whose only commits are the base's.
  // Nothing would change on replay, so there is no brief left to replay.
  const [branchTree, baseTree] = await Promise.all([
    gitOut(where, ["rev-parse", `${branchTip.out}^{tree}`], timeout),
    gitOut(where, ["rev-parse", `${baseTip.out}^{tree}`], timeout),
  ]);
  if (branchTree.ok && baseTree.ok && branchTree.out && branchTree.out === baseTree.out) {
    return { landed: true, why: `${head}'s tree is identical to ${baseRef}'s`, branch: head, base: baseRef, evidence: "tree" };
  }

  // (3) Every commit of its own is already in the base BY PATCH — the cherry-pick case a count cannot see, and the
  // reason the rule is patch-id and not ahead-by-N.
  const cherry = await gitOut(where, ["cherry", "-v", baseTip.out, branchTip.out], timeout);
  if (cherry.ok) {
    const ownCommits = cherry.out ? cherry.out.split("\n").filter((l) => /^[+-]\s/.test(l)) : [];
    if (ownCommits.length && ownCommits.every((l) => l.startsWith("-"))) {
      return {
        landed: true,
        why: `all ${ownCommits.length} commit${ownCommits.length === 1 ? "" : "s"} on ${head} are already in ${baseRef} by patch-id`,
        branch: head,
        base: baseRef,
        evidence: "patch-id",
      };
    }
  }

  // (4) The PR is the last authority: a squash-merge rewrites the patch, so git cannot see it, and the merged PR
  // is exactly the record that says the work landed.
  if (pr && /^MERGED$/i.test(String(pr.state || ""))) {
    return {
      landed: true,
      why: `its PR${pr.number ? ` #${pr.number}` : ""} reads MERGED`,
      branch: head,
      base: baseRef,
      evidence: "pr",
    };
  }

  return { landed: false, why: `${head} holds work ${baseRef} does not`, branch: head, base: baseRef };
}

// THE BASE'S OWN MOVE, for a turnover row's close: has the base this tree was cut from gone past the CUT POINT? A
// PR reads MERGED is one fact; a merge that the base never took is the stale cached verdict this check exists to
// refuse. `cutSha` is the commit the parent resolved to when the tree was cut (`row.parentSha`, written by the cut
// book), and an absent one is answered `moved: null` - the honest "cannot prove it" - never `false` and never `true`.
export async function baseMoved({ tree = null, base = null, cutSha = null, timeout = 8_000 } = {}) {
  const own = await ownTree(tree, { timeout });
  if (!own.ok) return { moved: null, why: own.why, gone: true };
  const where = own.dir;
  const baseRef = base || (await pickBase(where));
  if (!baseRef) return { moved: null, why: `no base branch to compare the cut point with`, base: null };
  const tip = await gitOut(where, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`], timeout);
  if (!tip.ok || !tip.out) return { moved: null, why: `could not read ${baseRef}`, base: baseRef };
  const cut = String(cutSha || "").trim().toLowerCase();
  if (!cut) return { moved: null, why: `the cut point is not recorded, so ${baseRef} moving past it cannot be proved`, base: baseRef, tip: tip.out };
  const now = String(tip.out).toLowerCase();
  const same = now.startsWith(cut) || cut.startsWith(now);
  return {
    moved: !same,
    base: baseRef,
    tip: tip.out,
    cutSha: cut,
    why: same ? `${baseRef} still stands at the cut point ${cut.slice(0, 7)}` : `${baseRef} moved to ${now.slice(0, 7)}, past the cut point ${cut.slice(0, 7)}`,
  };
}

// The PR's own word. Best effort and bounded: no `gh`, no network or no answer is `null`, which leaves the git
// evidence alone to decide. A merged PR is only ever used to SKIP a replay, so a slow or missing answer costs a
// redundant check, never a wrong skip.
export async function mergedPr(tree, branch, { timeout = 6_000 } = {}) {
  const where = await treeOf({ tree });
  if (!where || !branch) return null;
  const r = await run(
    "gh",
    ["pr", "list", "--head", String(branch), "--state", "merged", "--json", "number,state", "--limit", "1"],
    where,
    timeout,
  );
  if (!r.ok || !r.out) return null;
  try {
    const list = JSON.parse(r.out);
    const pr = Array.isArray(list) ? list[0] : null;
    return pr && /^MERGED$/i.test(String(pr.state || "")) ? { number: pr.number ?? null, state: "MERGED" } : null;
  } catch {
    return null;
  }
}

// THE LOCAL COMMIT A TREE OWES ITS PARENT, for a research row's settle: the newest commit its branch holds that the
// base does not. The proofs are `judgeLanded`'s, in the same order and for the same reason - an ancestor has already
// landed, an identical tree adds nothing, and what remains is read by `git cherry` patch-id, NEVER by an ahead-by-N
// count (a cherry-picked commit is ahead by one and adds nothing, and a squashed merge is ahead by one patch that git
// cannot match at all).
//
// Answers `{ sha, count, why, note }`. `sha` is null when the branch holds no commit the base lacks, and `count` says
// how many it does hold. `note` is the prose file those commits wrote (lib/note-path.js: the report, then the research
// note, then any doc), because a research row's reason names the note beside the sha and this is the read that knows
// what the tree actually left; it is null when the branch changed no prose at all. A tree that is gone, a branch that
// cannot be read or a base that cannot be found all answer `sha: null` with the reason, because "no commit could be
// proved" is the only safe reading of a failed read.
export async function localCommit({ tree = null, branch = null, base = null, timeout = 8_000 } = {}) {
  const own = await ownTree(tree, { timeout });
  if (!own.ok) return { sha: null, count: 0, why: own.why, gone: true };
  const where = own.dir;
  const head = branch || (await gitOut(where, ["rev-parse", "--abbrev-ref", "HEAD"])).out || null;
  if (!head || head === "HEAD") return { sha: null, count: 0, why: "its tree has no branch checked out" };
  const baseRef = base || (await pickBase(where));
  if (!baseRef) return { sha: null, count: 0, why: `no base branch to compare ${head} with` };
  const [branchTip, baseTip] = await Promise.all([
    gitOut(where, ["rev-parse", "--verify", "--quiet", `${head}^{commit}`], timeout),
    gitOut(where, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`], timeout),
  ]);
  if (!branchTip.ok || !baseTip.ok || !branchTip.out || !baseTip.out) {
    return { sha: null, count: 0, why: `could not read ${!branchTip.ok ? head : baseRef}` };
  }
  // (1) Already in the base: nothing new to prove.
  const ancestor = await gitOut(where, ["merge-base", "--is-ancestor", branchTip.out, baseTip.out], timeout);
  if (ancestor.ok) return { sha: null, count: 0, why: `${head} is already in ${baseRef}`, evidence: "ancestor" };
  // (2) Same content, different commit: a rebuilt branch adds nothing even though it is ahead by its own commits.
  const [branchTree, baseTree] = await Promise.all([
    gitOut(where, ["rev-parse", `${branchTip.out}^{tree}`], timeout),
    gitOut(where, ["rev-parse", `${baseTip.out}^{tree}`], timeout),
  ]);
  if (branchTree.ok && baseTree.ok && branchTree.out && branchTree.out === baseTree.out) {
    return { sha: null, count: 0, why: `${head}'s tree is identical to ${baseRef}'s`, evidence: "tree" };
  }
  // (3) The commits the base does not hold by patch. `git cherry` prints one mark per non-merge commit, `+` for a
  // commit the base lacks and `-` for one it already holds by patch-id; the LAST `+` line is the newest such commit,
  // and it is the sha the row's reason carries.
  const cherry = await gitOut(where, ["cherry", "-v", baseTip.out, branchTip.out], timeout);
  if (cherry.ok) {
    const ownCommits = cherry.out ? cherry.out.split("\n").filter((l) => /^[+-]\s/.test(l)) : [];
    const fresh = ownCommits.filter((l) => l.startsWith("+"));
    if (fresh.length) {
      const sha = fresh[fresh.length - 1].slice(2).trim().split(/\s+/)[0];
      // THE NOTE THE BRANCH WROTE, read over the whole range rather than the newest commit alone: a research tree
      // often commits the note and then a correction to it, and the note is still the file the reader opens. Three
      // dots, so the range starts at the merge base and a parent merged into the branch is not read as its own work.
      let note = null;
      const changed = await gitOut(where, ["diff", "--name-only", `${baseTip.out}...${branchTip.out}`], timeout);
      if (changed.ok && changed.out) note = notePathOf(changed.out.split("\n"));
      return {
        sha,
        count: fresh.length,
        why: `${fresh.length} commit${fresh.length === 1 ? "" : "s"} on ${head} ${fresh.length === 1 ? "is" : "are"} not in ${baseRef} by patch-id`,
        evidence: "patch-id",
        ...(note ? { note } : {}),
      };
    }
  }
  return { sha: null, count: 0, why: `${head} holds no commit ${baseRef} lacks by patch-id`, evidence: "patch-id" };
}
