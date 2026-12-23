// A CONTAINER'S BRANCH MAY BE DELETED ONLY WHEN IT IS PROVED SPENT (queue row 1478).
//
// WHY. A released container - its worktree removed, its branch left standing - used to read live for ever, on a row with
// nothing to press. The row gets real actions now, and one of them deletes the branch; a control that can lose the only
// copy of somebody's work is not a control, so this module is the gate in front of it and it answers one question:
//
//   IS THERE ANYTHING ON THIS BRANCH THAT MAIN DOES NOT ALREADY HAVE?
//
// Three proofs answer NO, and each one binds the TIP rather than the name (a reused name is exactly the case a name-only
// match gets wrong). They are the same tiers lib/turnover-retire.js accepts for retiring a name, read here through git
// and the panel's own pull-request index:
//
//   pr-at-tip        a MERGED pull request whose head ref is this branch and whose head sha IS the tip
//   zero-ahead       the tip is 0 commits ahead of the project's base (the branch adds nothing to main)
//   content-on-main  every file the tip touched is byte-identical between the tip and the base: a rewritten commit whose
//                    bytes landed. The LAST tier, and it is measured, never assumed
//
// A name that resolves nowhere is NOT this module's case (the registry's own prune and retirement rule own that), and a
// branch with a worktree standing on it is refused before anything is read: a tree is real work in progress, and the
// row's own `attach` is the press that puts one there.
//
// WHAT IT DOES NOT DO: it does not delete a worktree, does not touch the registry (the caller's `setProjectTurnover` is
// the one writer), and does not decide the row's state. It answers the proof, deletes the two refs the proof covers, and
// reports every step so a refusal names what it measured.
//
// IT ALSO WRITES NOTHING ON A REFUSAL. The refusal carries the facts it read - the ahead count, the last commit, the tip
// sha, and the pull request it looked for - so the reader can see what would have to happen before the branch is spent.

const collapse = (value) => String(value ?? "").trim().toLowerCase();
const cleanSha = (value) => {
  const sha = String(value ?? "").trim().toLowerCase();
  return /^[0-9a-f]{7,64}$/.test(sha) ? sha : "";
};
const firstLine = (text) => String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean)[0] || "";

/** The worktree paths standing on one branch, from `git worktree list --porcelain`. A block is `worktree <path>` then
 *  `branch refs/heads/<name>`; a detached HEAD block carries no branch and belongs to nobody. */
export function worktreesOn(porcelain = "", branch = "") {
  const want = collapse(branch);
  const out = [];
  let current = null;
  for (const line of String(porcelain || "").split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      current = { path: line.slice("worktree ".length).trim(), branch: "" };
      out.push(current);
    } else if (current && line.startsWith("branch ")) {
      current.branch = line.slice("branch ".length).trim().replace(/^refs\/heads\//, "");
    }
  }
  return out.filter((w) => w.path && want && collapse(w.branch) === want).map((w) => w.path);
}

/** The three proofs, in the order the answer prefers them. */
export const SPENT_PROOFS = ["pr-at-tip", "zero-ahead", "content-on-main"];

/** One sentence per proof, for the answer, the log and the report. */
export const SPENT_PROOF_SENTENCES = {
  "pr-at-tip": "a merged pull request names this branch at exactly this tip, so the merge landed it",
  "zero-ahead": "the branch is 0 commits ahead of the base, so main already carries everything on it",
  "content-on-main": "every file this branch touched is byte-identical on the base, so a rewrite landed it",
};

/**
 * THE PURE RULE. `ahead` is `git rev-list --count <base>..<tip>` (null when it could not be read), `identical` is whether
 * every file the tip touched is byte-identical on the base (null when it was not read), and `pr` is the merged pull
 * request at this tip (or null).
 *
 * Anything UNREAD is not a proof: an ahead count that could not be measured cannot show the branch is spent, and neither
 * can a content read that failed. The answer is therefore `spent: false` with the facts that were missing.
 */
export function spentProof({ branch = "", tip = "", pr = null, ahead = null, identical = null } = {}) {
  const name = String(branch || "").trim();
  const sha = cleanSha(tip);
  if (!name) return { spent: false, proof: "", why: "the branch names no name, so nothing can be proved about it" };
  // A NULL COUNT IS NOT A ZERO. `Number(null)` is 0 and `Number.isFinite(0)` is true, so the count is normalised here
  // once: an unread count stays null, and no tier may read it as "0 commits ahead".
  const count = ahead === null || ahead === undefined || !Number.isFinite(Number(ahead)) ? null : Number(ahead);
  if (pr && pr.number) {
    return {
      spent: true,
      proof: "pr-at-tip",
      why: SPENT_PROOF_SENTENCES["pr-at-tip"],
      pr: Number(pr.number),
    };
  }
  if (count === 0) {
    return { spent: true, proof: "zero-ahead", why: SPENT_PROOF_SENTENCES["zero-ahead"], ahead: 0 };
  }
  if (identical === true) {
    return { spent: true, proof: "content-on-main", why: SPENT_PROOF_SENTENCES["content-on-main"], identical: true };
  }
  // NOT SPENT, and the sentence says what was measured: the reader has to see why the delete is refused, not a shrug.
  const unread = [];
  if (count === null) unread.push("its ahead count could not be read");
  if (identical === null || identical === undefined) unread.push("its content against the base was not measured");
  if (!pr) unread.push("no merged pull request names it at this tip");
  const over = count === null ? "" : `it is ${count} commit${count === 1 ? "" : "s"} ahead of the base`;
  const said = [over, ...unread].filter(Boolean).join(", and ");
  return {
    spent: false,
    proof: "",
    why: `${name}${sha ? ` at ${sha.slice(0, 12)}` : ""} is not proved spent: ${said || "nothing shows its work landed"}`,
    ahead: count,
    identical: identical === true ? true : identical === false ? false : null,
  };
}

/** The merged pull request whose head IS this branch at this tip, or null. The newest number wins (a reused name). */
export function mergedPrAtTip(prs = [], branch = "", tip = "") {
  const name = collapse(branch);
  const sha = cleanSha(tip);
  if (!name || !sha) return null;
  let best = null;
  for (const row of Array.isArray(prs) ? prs : []) {
    if (!row || typeof row !== "object") continue;
    if (String(row.state ?? "").trim().toUpperCase() !== "MERGED" && !String(row.mergedAt ?? "").trim()) continue;
    if (collapse(row.headRefName) !== name) continue;
    if (cleanSha(row.headRefOid) !== sha) continue;
    const number = Number(row.number);
    if (!Number.isInteger(number) || number <= 0) continue;
    if (!best || number > Number(best.number)) best = row;
  }
  return best ? { number: Number(best.number), mergedAt: String(best.mergedAt ?? "").trim() } : null;
}

/**
 * THE GIT HALF: what the three proofs need, read from one checkout. Every read is bounded and every failure answers
 * `null` for that field rather than a zero: a repository that could not answer must not look spent.
 *
 * `git(dir, args, timeout)` is the panel's reader - it answers `{ ok, out, err }`. `prs` is the project's pull-request
 * records (lib/project.js `prIndex`), already read by the caller.
 *
 * @returns {{branch, tip, ahead, identical, files, lastSubject, pr, base}}
 */
export async function measureSpent({ project = null, branch = "", git, prs = [], base = "", timeout = 20000 } = {}) {
  const name = String(branch || "").trim();
  const dir = String(project?.path || "").trim();
  const wanted = String(base || project?.mainBranch || "main").trim();
  const out = { branch: name, base: wanted, tip: "", ahead: null, identical: null, files: null, lastSubject: "", pr: null };
  if (!name || !dir || typeof git !== "function") return out;
  // THE TIP: the local head first, then the project's remote spelling of the same name. Nothing resolves, nothing is
  // proved - and the caller's own registry rule (absent/retired) is what owns that case.
  const remote = String(project?.remote || "origin").trim() || "origin";
  for (const ref of [`refs/heads/${name}`, `refs/remotes/${remote}/${name}`, `refs/remotes/origin/${name}`]) {
    const seen = await git(dir, ["rev-parse", "--verify", "--quiet", ref], timeout);
    if (seen && seen.ok === true && String(seen.out || "").trim()) {
      out.tip = cleanSha(String(seen.out).trim());
      break;
    }
  }
  if (!out.tip) return out;
  out.pr = mergedPrAtTip(prs, name, out.tip);
  const ahead = await git(dir, ["rev-list", "--count", `${wanted}..${out.tip}`], timeout);
  const n = Number(String((ahead && ahead.out) || "").trim());
  out.ahead = ahead && ahead.ok === true && Number.isFinite(n) ? n : null;
  const log = await git(dir, ["log", "-1", "--format=%s", out.tip], timeout);
  if (log && log.ok === true) out.lastSubject = firstLine(log.out);
  // THE CONTENT TIER, only when it would change the answer: a tip already proved by its count or its pull request costs
  // no diff at all.
  if (!out.pr && out.ahead !== 0) {
    const mergeBase = await git(dir, ["merge-base", wanted, out.tip], timeout);
    const mb = String((mergeBase && mergeBase.out) || "").trim();
    if (mergeBase && mergeBase.ok === true && mb) {
      const touched = await git(dir, ["diff", "--name-only", mb, out.tip], timeout);
      const files = touched && touched.ok === true ? String(touched.out || "").split("\n").map((f) => f.trim()).filter(Boolean) : null;
      if (files) {
        out.files = files.length;
        if (!files.length) out.identical = true;
        else {
          const differing = await git(dir, ["diff", "--name-only", wanted, out.tip, "--", ...files], timeout);
          if (differing && differing.ok === true) out.identical = String(differing.out || "").trim() === "";
        }
      }
    }
  }
  return out;
}

/**
 * THE ACT, in the order that leaves the fewest half-deleted things, and only after the proof answered.
 *
 *   1. a worktree stands on it      -> refused, before any git read
 *   2. the three proofs             -> refused with the facts that were read
 *   3. `git branch -D` (local)      -> a failure stops here, and the remote is untouched
 *   4. `git push <remote> --delete` -> "remote ref does not exist" is not a failure (the merge may have taken it)
 *
 * The caller owns the registry write and decides what the row says afterwards. Every step rides the answer, so a report
 * can print what happened rather than a boolean.
 */
export async function deleteTurnoverBranch({
  project = null,
  branch = "",
  git,
  prs = [],
  trees = null,
  run = null,
  log = () => {},
  timeout = 30000,
} = {}) {
  const name = String(branch || "").trim();
  const dir = String(project?.path || "").trim();
  const steps = [];
  const step = (what, ok, detail = "") => {
    steps.push({ step: what, ok, detail: firstLine(detail) });
    return ok;
  };
  const refused = (gate, error) => ({ ok: false, gate, outcome: `refused: ${gate}`, error, steps, branch: name });
  if (!name) return refused("branch", "no branch was named");
  if (!dir) return refused("project", "the project has no path on this machine");
  if (typeof git !== "function") return refused("git", "no git reader was handed in");
  // 1. A TREE IS REAL WORK. The row's own `attach` press is what puts one back; a delete from under it is not offered.
  // `trees` is the caller's own read of git's worktree list; absent it, this module reads the list itself rather than
  // trusting that nobody remembered - a delete that skipped this gate would take a branch out from under a live tree.
  let standing = Array.isArray(trees) ? (Array.isArray(trees) ? trees : []).map((t) => String(t || "").trim()).filter(Boolean) : null;
  if (standing === null) {
    const listed = await git(dir, ["worktree", "list", "--porcelain"], timeout);
    if (!listed || listed.ok !== true) {
      return refused("worktree", `${name} cannot be deleted: git could not list the worktrees, so nothing here can prove no tree stands on it`);
    }
    standing = worktreesOn(String(listed.out || ""), name);
  }
  if (standing.length) {
    step("worktree", false, standing.join(", "));
    return refused("worktree", `${name} has a worktree standing on it (${standing.join(", ")}), so it is not a released container - remove the tree first`);
  }
  step("worktree", true, "no worktree stands on it");
  // 2. THE PROOF.
  const facts = await measureSpent({ project, branch: name, git, prs, timeout });
  const proof = spentProof(facts);
  if (!proof.spent) {
    step("proof", false, proof.why);
    return { ...refused("proof", proof.why), facts, proof };
  }
  step("proof", true, `${proof.proof} - ${proof.why}${facts.tip ? ` (tip ${facts.tip.slice(0, 12)})` : ""}`);
  // 3./4. THE REFS. `git` reads and `run` writes (the panel's child runner); a caller that hands no writer gets the reader.
  const writer = typeof run === "function" ? run : null;
  const act = async (args, budget) => (writer ? writer(args, dir, budget) : git(dir, args, budget));
  const localRef = await git(dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`], timeout);
  if (localRef && localRef.ok === true && String(localRef.out || "").trim()) {
    const del = await act(["branch", "-D", name], 30000);
    if (!del || del.ok !== true) {
      const detail = String((del && (del.err || del.out)) || "git branch -D did not answer ok");
      step("branch", false, detail);
      return { ...refused("branch", `the local branch ${name} could not be deleted - ${firstLine(detail)} (nothing on the remote was touched)`), facts, proof };
    }
    step("branch", true, `deleted ${name} locally`);
  } else {
    step("branch", true, `${name} had no local head`);
  }
  const remoteName = String(project?.remote || "origin").trim() || "origin";
  // A BRANCH THE REMOTE DOES NOT HAVE IS ALREADY IN THE STATE THE DELETE WANTS. The remote read is asked first, so a
  // repository with no `origin` at all, or a branch that was ever only local, does not end the act on a failed push
  // after the local head is already gone.
  let remoteDetail = "";
  const remoteRef = await git(dir, ["rev-parse", "--verify", "--quiet", `refs/remotes/${remoteName}/${name}`], timeout);
  if (!(remoteRef && remoteRef.ok === true && String(remoteRef.out || "").trim())) {
    remoteDetail = `${name} was not on ${remoteName}`;
    step("remote", true, remoteDetail);
  } else {
    const push = await act(["push", remoteName, "--delete", name], 120000);
    if (push && push.ok === true) {
      remoteDetail = `deleted ${name} on ${remoteName}`;
      step("remote", true, remoteDetail);
    } else {
      const said = String((push && (push.err || push.out)) || "");
      if (/remote ref does not exist/i.test(said)) {
        remoteDetail = `${name} was not on ${remoteName}`;
        step("remote", true, remoteDetail);
      } else {
        step("remote", false, said || "git push --delete did not answer ok");
        return { ...refused("remote", `the branch ${name} could not be deleted from ${remoteName} - ${firstLine(said) || "the push did not answer"} (the local head is already gone)`), facts, proof };
      }
    }
  }
  log(`turnover container: deleted ${name} - ${proof.proof} (${proof.why})${remoteDetail ? `; ${remoteDetail}` : ""}`);
  return {
    ok: true,
    outcome: "deleted",
    gate: null,
    branch: name,
    proof,
    facts,
    steps,
    detail: `${proof.proof} - ${proof.why}${facts.tip ? `; tip ${facts.tip.slice(0, 12)}` : ""}; ${remoteDetail}`,
  };
}
