// A TURNOVER BRANCH THAT IS GONE IS NOT A TURNOVER BRANCH: the registry-side half of the panel hygiene rule.
//
// WHERE THIS COMES FROM. `turnoverBranches` (lib/project-turnover.js) is the project's list of branches its work rolls
// up into: a cut starts from one, children are cut from it, and it is what the settings bar edits. Nothing ever removed
// an entry when the branch behind it was deleted - a branch is deleted by a merge landing, a cleanup, or `git branch
// -D` by hand - so the list grew dead names. Measured 2026-12-04 on the live panel: 203 entries across 15 projects, of
// which 85 resolved neither under `refs/heads` nor under a remote ref (agent-worktree-gui 77, sales-territory-poc-python
// 7, sales-citdev-POC-build-1 1). Every one of them was still offered to the cut and drawn by the chip.
//
// THE RULE: an entry whose branch resolves NOWHERE is dropped from the registry, and the drop is journalled with the
// branch and its key. An entry whose branch still resolves - locally, or as the last fetch left it under
// `refs/remotes/origin/` (or the project's own remote, when that remote is not called origin) - is kept, even when the
// other half is missing: a branch that exists only on the remote is still a branch, and a local-only branch is what a
// turnover container is before its first push.
//
// FAIL CLOSED. A git read that could not answer prunes NOTHING: an unreadable repository, a locked object store, a
// folder that is not a repo at all. Deleting a reader's setting because a subprocess failed is worse than keeping a
// dead name for another pass. The same rule covers a project whose path is missing: no read, no prune.
//
// NEVER A DELETE. This module removes ENTRIES from a list of names in config.json. It does not delete a branch, does
// not delete a worktree, does not run `git branch -D` or `git worktree remove`, and it never touches a tree a live job
// is in (it has no tree at all to touch).
//
// A RECORDED DEAD ENTRY IS KEPT, NOT DROPPED (queue row 1217). The prune was written when a dead name was only noise.
// The state read now has to REPORT a turnover that disappeared - with the reason and the sha it used to carry - and a
// branch that was renamed has to be followed instead of lost. Both need the entry to stay in the list: the check
// (lib/turnover-ref.js) marks it absent and the presentation stops offering it, while the name, the sha in
// lib/turnover-tips.js and the reason remain visible. Only an entry this panel NEVER SAW resolve is dropped by name,
// which is exactly the legacy shape the 2026-12-04 sweep measured. `recorded` is that distinction, passed in by the
// caller from the tip book.
//
// The pure half (`deadTurnoverEntries`) takes the two ref lists and answers `{ kept, dropped, absent }`; the async half
// (`pruneProjectTurnover`) reads the refs once through the panel's own `gitIn` and hands the kept list to the caller's
// writer, which is `setProjectTurnover` in the composition root - the one writer that owns the config file, the live
// config, the registry and the store patch.
//
// THE SECOND HALF IS THE SWEEP (queue row 1710, below the fold). A TREELESS LOCAL branch is the one shape neither rule
// above can retire: the orphan fold (public/core/orphan-containers.js) keeps any local head by its `local` fact, this
// module's prune only drops a name that resolves NOWHERE, and `merge-base --is-ancestor` answers unmerged for every
// squash landing. Measured on 2026-12-31: 119 local branches, 53 standing in a worktree, 66 with no tree and every one
// of them local-only. `sweepFate` is the rule that puts each of those in one of four answers - pile 1 (landed, safe to
// delete), pile 2 (the only copy of work main lacks), kept by a fact, awaiting the reader's decision - and
// `readSweepFacts` is the git half that measures the fact which makes a delete safe: whether every file the branch
// TOUCHED is byte-identical to the base. IT STILL NEVER DELETES: the press is tools/sweep-landed-branches.mjs, which
// asks this module for the fate and re-measures it before it acts.
import { createHash } from "node:crypto";

import { releasedEntry, turnoverBranchesOf } from "./project-turnover.js";
// THE ORPHAN RULE IS THE PAGE'S, read here for its global (the load contract public/core/collision-history.js and
// lib/collision-book.js already use): a branch that exists only on the remote, with no worktree, no local head, no
// live run and nothing uncommitted, is not a container in use. One rule, both sides.
import "../public/core/orphan-containers.js";
// THE NO-TREE COUNTER IS THE PAGE'S TOO (queue row 1783): the project card's chip and this sweep's COUNTS block are one
// function over one shape, so the number in the pane and the number in the plan cannot be two counts of two sets.
import "../public/core/no-tree-count.js";

const noTreeBook = globalThis.wtNoTreeCount;
if (!noTreeBook || typeof noTreeBook.counts !== "function") {
  throw new Error("public/core/no-tree-count.js did not publish wtNoTreeCount");
}
/** The counting rule the card's chip and this module's `sweepCounts` share. */
export const noTreeCounts = noTreeBook.counts;
/** The same function's cheap split: every local head against the branches the worktrees stand on. */
export const noTreeSplit = noTreeBook.splitOf;

/** How many refs one project may answer with before the list is treated as unreadable (a `for-each-ref` typo guard). */
export const TURNOVER_REF_LIMIT = 20000;

const collapse = (value) => String(value ?? "").trim().toLowerCase();

/**
 * THE PURE RULE. `entries` is a normalised `turnoverBranches` list (`{branch, key}`); `heads` the local branch names
 * (`refs/heads`) and `remoteBranches` the branch names the last fetch left under the remote (`origin/<name>` with the
 * prefix taken off). Both are compared case-insensitively, because a ref name is not a case-sensitive fact on Windows
 * and a settings list must not prune a branch that exists because a reader typed it in another case.
 *
 * `recorded` is the set of lower-cased names the panel has a recorded tip for (lib/turnover-tips.js). A dead entry the
 * panel once SAW live is KEPT and reads absent (queue row 1217): dropping it threw away the reason and the sha, and a
 * renamed branch would have gone with it. Only a name that never resolved while this panel was watching is dropped,
 * which is the shape the 2026-12-04 sweep measured (85 legacy names across 15 projects).
 *
 * @returns `{ kept, dropped, absent }`, all in the input's order, each entry the same `{branch, key}` shape it came in
 *          as; `absent` is the recorded dead entries that stay in `kept` on purpose.
 */
export function deadTurnoverEntries(entries, { heads = [], remoteBranches = [], recorded = [] } = {}) {
  const local = new Set((Array.isArray(heads) ? heads : []).map(collapse).filter(Boolean));
  const remote = new Set((Array.isArray(remoteBranches) ? remoteBranches : []).map(collapse).filter(Boolean));
  const known = new Set((Array.isArray(recorded) ? recorded : []).map(collapse).filter(Boolean));
  const kept = [];
  const dropped = [];
  const absent = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const branch = String(entry?.branch || "").trim();
    if (!branch) continue;
    const name = collapse(branch);
    if (local.has(name) || remote.has(name)) kept.push(entry);
    // A RELEASED NAME IS A RECORD, NOT NOISE (queue row 1390): its pull request merged and its head was deleted at the
    // merge, and the entry is what carries the parent that hangs child trees under their container. The prune has
    // nothing to say about it even when no tip was ever recorded, because the stamp is stronger evidence than a tip.
    else if (releasedEntry(entry)) {
      kept.push(entry);
      absent.push(entry);
    } else if (known.has(name)) {
      kept.push(entry);
      absent.push(entry);
    } else dropped.push(entry);
  }
  return { kept, dropped, absent };
}

/** The sentence a prune writes, for the journal and for a report: the branch, and the key it was filed under. */
export function turnoverDropLine(entry, { project = "" } = {}) {
  const key = entry?.key ? ` (key ${entry.key})` : " (no key)";
  const where = project ? `${project}: ` : "";
  return `${where}turnover registry: dropped ${entry?.branch || "(no branch)"}${key} - its branch resolves neither under refs/heads nor under the last fetch's refs/remotes`;
}

/**
 * THE REF READ, one git process per project. `refs/heads` and `refs/remotes` in one `for-each-ref`, because the two
 * halves are one question ("does this branch exist anywhere this checkout can see") and two spawns cost twice for no
 * extra answer. `<remote>/HEAD` is the remote's symbolic default-branch ref, not a branch, and is refused.
 *
 * `origin` is read always; `project.remote` is read as well when the project's remote is not literally named origin,
 * because a project on `github` (this box's convention) has no refs/remotes/origin at all and pruning against an empty
 * origin would drop every branch it names.
 *
 * @returns `{ ok: true, heads, remoteBranches, shas, note }` or `{ ok: false, why }` - `ok` false means "do not prune".
 */
export async function readTurnoverRefs(project, { git, timeout = 25000 } = {}) {
  const path = String(project?.path || "").trim();
  if (!path) return { ok: false, why: "the project has no path on this machine" };
  if (typeof git !== "function") return { ok: false, why: "no git reader was handed in" };
  const out = await git(path, ["for-each-ref", "--format=%(refname)%09%(refname:short)%09%(objectname)", "refs/heads", "refs/remotes"], timeout);
  if (!out || out.ok !== true) {
    return { ok: false, why: `git could not list the refs (${String((out && (out.err || out.out)) || "no answer").slice(0, 160)})` };
  }
  const wanted = new Set(["origin"]);
  const named = String(project?.remote || "").trim();
  if (named) wanted.add(named);
  const heads = [];
  const remoteBranches = [];
  // THE SHA OF EVERY REF, keyed by the lower-cased branch name: this is what a recorded tip is compared against, and
  // what an absent turnover reports. A local head wins over the remote spelling of the same name (the local ref is what
  // this checkout cuts from), and a ref whose objectname did not read is simply absent from the map.
  const shas = {};
  const lines = String(out.out || "").split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length > TURNOVER_REF_LIMIT) return { ok: false, why: `the ref list is ${lines.length} lines, past the ${TURNOVER_REF_LIMIT} guard` };
  // The FULL refname leads, so the namespace is never guessed: a local branch may contain a slash (`feat/x`) and a
  // bare `%(refname:short)` would read its first segment as a remote.
  for (const line of lines) {
    const [full, short, objectname] = line.split("\t");
    const ref = String(full || "").trim();
    const sha = String(objectname || "").trim().toLowerCase();
    const validSha = /^[0-9a-f]{7,64}$/.test(sha) ? sha : "";
    if (ref.startsWith("refs/heads/")) {
      const name = String(short || ref.slice("refs/heads/".length)).trim();
      if (!name) continue;
      heads.push(name);
      if (validSha && !shas[name.toLowerCase()]) shas[name.toLowerCase()] = validSha;
      continue;
    }
    const m = /^refs\/remotes\/([^/]+)\/(.+)$/.exec(ref);
    if (m && wanted.has(m[1]) && m[2] !== "HEAD") {
      remoteBranches.push(m[2]);
      if (validSha && !shas[m[2].toLowerCase()]) shas[m[2].toLowerCase()] = validSha;
    }
  }
  return { ok: true, heads, remoteBranches, shas, note: `${heads.length} local, ${remoteBranches.length} on ${[...wanted].join("/")}` };
}

/**
 * One project's prune. Reads the refs, applies the pure rule, and hands the KEPT list to `save(kept, dropped)` only
 * when something was dropped. The journal is called once per dropped entry, after the save answered ok - a line about a
 * write that failed is a lie about the registry.
 *
 * `refs` rides the answer (heads and remote branch names, already read) so the caller's own follow-up - the container
 * facts the chart folds on - costs no second `for-each-ref`.
 *
 * @param save  `(kept, dropped) => Promise<{ok, error?}>`; the composition root's `setProjectTurnover` adapter
 * @param journal  `(line) => void`; the reader's journal (an assistant's `journalAdd`, or a test's collector)
 * @param refs  a ref read the caller already made (lib/turnover-ref.js shares one `for-each-ref` with the resolution
 *              check); absent, this reads its own
 * @param recorded  the lower-cased names the panel has a tip for (lib/turnover-tips.js): a dead entry with a recorded
 *                  tip stays in the registry and reads absent instead of being dropped by name
 * @returns `{ ok, kept, dropped, absent, refs, why }` - `ok: false` with `why` whenever the read or the write refused,
 *          and the registry is untouched in that case.
 */
export async function pruneProjectTurnover({ project, git, save, journal = () => {}, timeout = 25000, refs: given = null, recorded = [] } = {}) {
  const entries = turnoverBranchesOf(project);
  if (!entries.length) return { ok: true, kept: entries, dropped: [], absent: [], refs: null, why: "the project names no turnover branch" };
  const refs = given || (await readTurnoverRefs(project, { git, timeout }));
  if (refs.ok !== true) return { ok: false, kept: entries, dropped: [], absent: [], refs: null, why: refs.why };
  const { kept, dropped, absent } = deadTurnoverEntries(entries, { ...refs, recorded });
  const read = { heads: refs.heads, remoteBranches: refs.remoteBranches, shas: refs.shas || {} };
  if (!dropped.length) return { ok: true, kept, dropped: [], absent, refs: read, why: "" };
  if (typeof save !== "function") return { ok: false, kept: entries, dropped, absent, refs: read, why: "no writer was handed in" };
  const written = await save(kept, dropped);
  if (!written || written.ok !== true) {
    return { ok: false, kept: entries, dropped, absent, refs: read, why: String((written && written.error) || "the registry write did not answer ok") };
  }
  for (const entry of dropped) journal(turnoverDropLine(entry, { project: project?.name || "" }));
  return { ok: true, kept, dropped, absent, refs: read, why: "" };
}

// ---- the container facts the chart folds on, and what a delete would lose -----------------------------------------
//
// THE RULE LIVES IN public/core/orphan-containers.js (`containerFate`), because the CHART is what draws the group and
// the page and this module must not hold two answers. What is here is the git half: the facts one entry has NOW, and -
// for the branches the rule calls orphans - the three things a delete has to name before anyone presses it.

/** The page's own rule, through the global its classic-script load publishes. */
export function orphanRule() {
  return globalThis.wtOrphanContainers || null;
}

const normTreePath = (value) => String(value ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/**
 * THE REF-SIDE FACTS for one entry: no git here, every answer is one of the lists the caller already read.
 *
 * @param entry     `{ branch, key }` from `turnoverBranchesOf`
 * @param heads     the local branch names (`refs/heads`)
 * @param remoteBranches  the branch names the last fetch left under the project's remote
 * @param trees     the worktree paths standing on this branch (`git worktree list`)
 * @param liveTrees the tree paths a live run holds
 * @param dirtyTrees the tree paths whose worktree has uncommitted changes
 */
export function containerFactsFrom(entry, { heads = [], remoteBranches = [], trees = [], liveTrees = [], dirtyTrees = [] } = {}) {
  const branch = String(entry?.branch || "").trim();
  const name = branch.toLowerCase();
  const standing = (Array.isArray(trees) ? trees : []).map(normTreePath).filter(Boolean);
  const live = new Set((Array.isArray(liveTrees) ? liveTrees : []).map(normTreePath).filter(Boolean));
  const dirty = new Set((Array.isArray(dirtyTrees) ? dirtyTrees : []).map(normTreePath).filter(Boolean));
  return {
    branch,
    key: entry?.key || null,
    tree: standing.length > 0,
    local: (Array.isArray(heads) ? heads : []).some((h) => String(h).trim().toLowerCase() === name),
    remote: (Array.isArray(remoteBranches) ? remoteBranches : []).some((r) => String(r).trim().toLowerCase() === name),
    run: standing.some((p) => live.has(p)),
    dirty: standing.some((p) => dirty.has(p)),
    trees: standing,
    ahead: null,
    lastSubject: null,
    lastDate: null,
    identical: null,
    files: null,
  };
}

/** Which of these facts the one rule calls orphans, in the list's order. Nothing is decided without the rule. */
export function orphanTurnoverEntries(facts = []) {
  const rule = orphanRule();
  if (!rule || typeof rule.containerFate !== "function") return [];
  return (Array.isArray(facts) ? facts : []).filter((f) => f && rule.containerFate(f).fold);
}

/**
 * THE THREE FACTS A DELETE NAMES, for the branches the rule calls orphans, read from git: how far ahead of the base
 * the branch is, the last commit's subject and date, and whether the files THAT BRANCH touched are byte-identical to
 * the base. One `rev-list`, one `log` and one `diff` per orphan, capped: an entry past the cap keeps its fold but
 * carries unread fields, and the card says so rather than printing a zero.
 *
 * A read that failed answers null for that field - never 0 and never "identical". Nothing here deletes anything.
 */
export async function readContainerLosses({ project = null, facts = [], git, base = "", limit = 40, timeout = 20000 } = {}) {
  if (typeof git !== "function") return facts;
  const wanted = String(base || "").trim();
  if (!wanted) return facts;
  const name = String(project?.remote || "origin").trim() || "origin";
  const refs = ["refs/remotes/" + name, "refs/remotes/origin"];
  let spent = 0;
  for (const fact of facts) {
    if (!fact || !fact.branch) continue;
    const rule = orphanRule();
    if (!rule || !rule.containerFate(fact).fold) continue;
    if (spent >= limit) break;
    spent += 1;
    // The ref this branch resolves on: the project's own remote first, then origin.
    let ref = "";
    for (const prefix of refs) {
      const full = `${prefix}/${fact.branch}`;
      const seen = await git(String(project?.path || "").trim(), ["rev-parse", "--verify", "--quiet", full], timeout);
      if (seen && seen.ok === true && String(seen.out || "").trim()) {
        ref = full;
        break;
      }
    }
    if (!ref) continue;
    const dir = String(project?.path || "").trim();
    const ahead = await git(dir, ["rev-list", "--count", `${wanted}..${ref}`], timeout);
    const n = Number(String((ahead && ahead.out) || "").trim());
    fact.ahead = ahead && ahead.ok === true && Number.isFinite(n) ? n : null;
    const log = await git(dir, ["log", "-1", "--format=%s%x09%cI", ref], timeout);
    if (log && log.ok === true && String(log.out || "").trim()) {
      const [subject, date] = String(log.out).trim().split("\t");
      fact.lastSubject = String(subject || "").trim() || null;
      fact.lastDate = String(date || "").trim() || null;
    }
    const mergeBase = await git(dir, ["merge-base", wanted, ref], timeout);
    const mb = String((mergeBase && mergeBase.out) || "").trim();
    if (!mergeBase || mergeBase.ok !== true || !mb) continue;
    const touched = await git(dir, ["diff", "--name-only", mb, ref], timeout);
    const files = touched && touched.ok === true ? String(touched.out || "").split("\n").map((f) => f.trim()).filter(Boolean) : null;
    if (!files) continue;
    fact.files = files.length;
    if (!files.length) {
      fact.identical = true;
      continue;
    }
    // WHICH OF THOSE FILES STILL DIFFER from the base, as DATA rather than an exit status: `--quiet` answers a
    // difference with exit 1, and this panel's git helper reports a benign exit 1 as a failure with no way to tell it
    // from a real one. An empty list IS byte-identity for the set that was asked about.
    const differing = await git(dir, ["diff", "--name-only", wanted, ref, "--", ...files], timeout);
    if (!differing || differing.ok !== true) continue;
    fact.identical = String(differing.out || "").trim() === "";
  }
  return facts;
}

// ---- THE SWEEP: a treeless local branch, and whether its work has landed (queue row 1710) -------------------------
//
// WHY FOUR ANSWERS AND NOT TWO. A branch may be deleted only when every file it touched is byte-identical to the base:
// that is the one fact a squash landing leaves behind, and it is what the row asks for. Everything else is evidence of
// work somebody may still want, and the reader ruled on each kind in his own words: cleanup/* may go only when its
// merge target can be shown to carry its work (proved per branch, printed beside the name), salvage/ and keep/ are the
// only copy of that work and stay, backup/ was named in neither half of his decision and is listed on its own line as
// awaiting it. A branch a worktree, a live run or a dirty tree stands on is kept whatever any of that says.
//
// THE ORDER IS THE SAFETY. The keep facts are asked first (a tree is real work in progress), then the reader's own
// keeps, and only then the identity test. `identical === true` is the ONLY value that makes a branch deletable by the
// sweep; null means the comparison was not made, and a branch nobody measured is not a branch that landed.

/** The four answers, in the order a report prints them. */
export const SWEEP_PILE_1 = "pile-1";
export const SWEEP_PILE_2 = "pile-2";
export const SWEEP_KEPT = "kept";
export const SWEEP_AWAITING = "awaiting-decision";
export const SWEEP_PILES = [SWEEP_PILE_1, SWEEP_PILE_2, SWEEP_KEPT, SWEEP_AWAITING];
// THE FOUR NAMES ARE ONE SET ON BOTH SIDES OF THE WIRE (queue row 1783). `sweepCounts` is the page's counting function
// now, and it counts a fate by the string this file's rule answers; a rename that reached only one of the two would
// make every pile count zero while both surfaces still printed a number. So the page's copy is checked here, at load.
{
  const names = noTreeBook.piles || {};
  const pairs = [
    [SWEEP_PILE_1, names.PILE_1],
    [SWEEP_PILE_2, names.PILE_2],
    [SWEEP_KEPT, names.KEPT],
    [SWEEP_AWAITING, names.AWAITING],
  ];
  for (const [mine, theirs] of pairs) {
    if (mine !== theirs) throw new Error(`public/core/no-tree-count.js counts the pile "${theirs}" where this rule says "${mine}"`);
  }
}

/**
 * What a press may remove, and by whose rule: `sweep` is pile 1 and is what the sweep's own apply removes; `cleanup` is
 * a cleanup/* branch whose merge target was PROVED to carry its work, which the reader allowed on a press that names
 * it - the sweep's apply leaves it alone so one press can never grow into two rules.
 */
export const SWEEP_DELETABLE = ["sweep", "cleanup"];

/** The branch namespaces the reader ruled on, and nothing else: `backup-20261203` is not `backup/`. */
const SWEEP_NAMESPACES = new Set(["cleanup", "backup", "salvage", "keep"]);

/** `cleanup/x` -> "cleanup"; `backup-row888` -> "" (the reader's `backup/*` is a namespace, not a prefix). */
export function sweepNamespace(branch) {
  const name = String(branch || "").trim().toLowerCase();
  const cut = name.indexOf("/");
  if (cut <= 0) return "";
  const head = name.slice(0, cut);
  return SWEEP_NAMESPACES.has(head) ? head : "";
}

const sweepPlural = (n, one, many) => `${n} ${Number(n) === 1 ? one : many}`;
const sweepShort = (sha) => String(sha || "").trim().slice(0, 12);

/** The last commit's subject and date as one clause. Never invents either half. */
const sweepLastWords = (facts) => {
  const subject = String((facts && facts.lastSubject) || "").trim();
  const date = String((facts && facts.lastDate) || "").trim();
  const when = date ? ` on ${date.slice(0, 10)}` : "";
  if (subject) return `last "${subject}"${when}`;
  return date ? `last commit${when}` : "its last commit was not read";
};

/** The ahead count as one clause. A count nobody read stays unread - never a zero. */
const sweepAheadWords = (facts, base) => {
  const raw = facts ? facts.ahead : null;
  if (raw === null || raw === undefined || !Number.isFinite(Number(raw))) return "its ahead count was not read";
  const count = Math.max(0, Math.trunc(Number(raw)));
  return `${count} ${count === 1 ? "commit" : "commits"} ahead of ${base}`;
};

/** The byte-identity verdict against one ref, in words, with the counts that were measured. */
const sweepContentWords = (facts, base) => {
  const files = Number.isFinite(Number(facts && facts.files)) ? Math.max(0, Math.trunc(Number(facts.files))) : null;
  const differing = Number.isFinite(Number(facts && facts.differing)) ? Math.max(0, Math.trunc(Number(facts.differing))) : null;
  if (facts && facts.identical === true) {
    return files === 0
      ? `it touches no file of its own on ${base}`
      : `every file it touched (${sweepPlural(files, "file", "files")}) is byte-identical to ${base}`;
  }
  if (facts && facts.identical === false) {
    return files === null || differing === null
      ? `its touched files differ from ${base}`
      : `${differing} of the ${sweepPlural(files, "file", "files")} it touched differ from ${base}`;
  }
  return `its touched files were not compared to ${base}`;
};

/**
 * THE SWEEP'S RULE. `facts` is one branch record: `{ branch, base, tree, trees, run, dirty, local, remote, tip, ahead,
 * identical, files, differing, lastSubject, lastDate, target, targetCarries, targetWhy }` - every flag a boolean the
 * caller read, every count a measurement or null.
 *
 * Answers `{ pile, reason, deletable, why }`: `pile` one of `SWEEP_PILES`, `deletable` one of `SWEEP_DELETABLE` or
 * null, and `why` the one sentence the tool prints beside the branch name - it carries the proof, so a name is never
 * printed without the fact that decided it.
 */
export function sweepFate(facts = {}) {
  const f = facts && typeof facts === "object" ? facts : {};
  const branch = String(f.branch || "").trim();
  const base = String(f.base || "origin/main").trim() || "origin/main";
  const trees = (Array.isArray(f.trees) ? f.trees : []).map((t) => String(t || "").trim()).filter(Boolean);
  const where = trees.length ? ` (${trees[0]})` : "";
  if (!branch) return { pile: SWEEP_KEPT, reason: "unnamed", deletable: null, why: "the row names no branch, so nothing here can be proved about it" };
  // 1. THE KEEP FACTS, strongest first so the printed sentence names the fact that matters: something is working in a
  // tree right now (a live run), then work nobody has committed (a dirty tree), then a tree at all (real work in
  // progress). A treeless branch has none of them, which is the whole reason the sweep exists.
  if (f.run === true) return { pile: SWEEP_KEPT, reason: "run", deletable: null, why: `a live run holds the tree on it${where}` };
  if (f.dirty === true) return { pile: SWEEP_KEPT, reason: "dirty", deletable: null, why: `its tree has uncommitted changes${where}` };
  if (f.tree === true || trees.length) return { pile: SWEEP_KEPT, reason: "tree", deletable: null, why: `a worktree stands on it${where}` };
  // 2. THE READER'S OWN KEEPS, before any pile: they are his words, and a name he named to keep is never swept.
  const ns = sweepNamespace(branch);
  const head = `${sweepAheadWords(f, base)}, ${sweepLastWords(f)}`;
  if (ns === "backup") {
    return {
      pile: SWEEP_AWAITING,
      reason: "backup-unruled",
      deletable: null,
      why: `${head} - backup/ was named in neither half of the reader's decision, so it is kept and listed on its own line as awaiting it (${sweepContentWords(f, base)})`,
    };
  }
  if (ns === "salvage" || ns === "keep") {
    return {
      pile: SWEEP_PILE_2,
      reason: "reader-keep",
      deletable: null,
      why: `${head} - ${ns}/ is the only copy of that work, so it is kept (${sweepContentWords(f, base)})`,
    };
  }
  // 3. PILE 1: every file it touched is byte-identical to the base. The one fact a rewrite leaves behind.
  if (f.identical === true) {
    return {
      pile: SWEEP_PILE_1,
      reason: "content-on-main",
      deletable: "sweep",
      why: `${head} - ${sweepContentWords(f, base)}, so the work is on ${base} whatever ancestry says`,
    };
  }
  // 3b. PILE 1, PROVED BY PATCH: every commit it adds is already on the base by patch (a rebased or cherry-picked
  // landing). The touched files can differ from the base's current version because the base moved on afterwards, which
  // is what made such a landed branch read as "the only copy of that work" under the byte-identity test alone.
  if (f.equivalent === true) {
    return {
      pile: SWEEP_PILE_1,
      reason: "cherry-on-main",
      deletable: "sweep",
      why: `${head} - every commit it adds is already on ${base} by patch (rebased or cherry-picked), so the work is on ${base} whatever the file versions say (${sweepContentWords(f, base)})`,
    };
  }
  // 4. PILE 2, SPLIT. A cleanup/* branch is deletable only when its own merge target is PROVED to carry its work.
  if (ns === "cleanup") {
    const target = String(f.target || "").trim();
    const on = target ? ` ${target}` : "";
    if (f.targetCarries === true) {
      return {
        pile: SWEEP_PILE_2,
        reason: "cleanup-proved",
        deletable: "cleanup",
        why: `${head} - cleanup/, and its merge target${on} carries its work: ${String(f.targetWhy || "").trim() || "the target's own files are byte-identical"}`,
      };
    }
    return {
      pile: SWEEP_PILE_2,
      reason: "cleanup-unproved",
      deletable: null,
      why: `${head} - cleanup/, but its merge target does not carry its work: ${String(f.targetWhy || "").trim() || "the carriage was not measured"}`,
    };
  }
  // 5. PILE 2: the only copy of work the base does not have. Listed with the count, the last commit and the identity.
  if (f.identical === false) {
    return {
      pile: SWEEP_PILE_2,
      reason: "only-copy",
      deletable: null,
      why: `${head} - ${sweepContentWords(f, base)}, so this branch is the only copy of that work`,
    };
  }
  return {
    pile: SWEEP_PILE_2,
    reason: "unread",
    deletable: null,
    why: `${head} - ${sweepContentWords(f, base)}, so nothing shows its work landed`,
  };
}

/** The counts a dry run has to make add up: four piles, the two kinds of deletable, and the treeless total. */
export function sweepCounts(list = []) {
  // ONE DERIVATION, TWO READERS (queue row 1783). The piles, the flag split and the treeless total are
  // public/core/no-tree-count.js `counts` over these same facts, which is the function the project card's chip reads:
  // the card read 41 and this block printed 63 because each counted its own set, and the fix is that there is no second
  // counter left to disagree with. `sweepFate` is handed in, so the rule about what may be deleted is still this file's.
  return noTreeCounts(list, { fateOf: sweepFate });
}

/** The worktree list as branch rows: `worktree <path>` then `branch refs/heads/<name>`, a detached HEAD carrying none. */
export function worktreeBranches(porcelain = "") {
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
  return out.filter((t) => t.path);
}

/**
 * ONE BRANCH'S CONTENT AGAINST THE BASE, read from one checkout: its tip, how far ahead it is, the last commit, and
 * whether every file it touched is byte-identical to the base (the squash-landing witness). Every read that fails
 * answers null for that field - never 0 and never "identical" - so an unread branch is never a deletable one.
 *
 * `known` is what a fleet read already has: `{ tip, subject, date }` from one `for-each-ref`. Given the tip, the
 * `rev-parse` is skipped; given the subject, the `log` is skipped. Two reads per branch are the floor of the question
 * (`base...tip` for the touched files, then the identity diff over them), and a one-off sweep of a hundred branches
 * is a hundred pairs, not a hundred quartets.
 */
export async function readBranchContent({ dir = "", git, base = "origin/main", branch = "", known = null, timeout = 20000 } = {}) {
  const facts = { branch: String(branch || "").trim(), tip: "", ahead: null, files: null, differing: null, identical: null, equivalent: null, lastSubject: "", lastDate: "" };
  if (!facts.branch || !dir || typeof git !== "function") return facts;
  const seed = known && typeof known === "object" ? known : {};
  const seededTip = String(seed.tip || "").trim();
  if (seededTip) facts.tip = seededTip;
  else {
    const seen = await git(dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${facts.branch}^{commit}`], timeout);
    if (!seen || seen.ok !== true || !String(seen.out || "").trim()) return facts;
    facts.tip = String(seen.out || "").trim().split(/\r?\n/).pop().trim();
  }
  const ahead = await git(dir, ["rev-list", "--count", `${base}..${facts.tip}`], timeout);
  const n = Number(String((ahead && ahead.out) || "").trim());
  facts.ahead = ahead && ahead.ok === true && Number.isFinite(n) ? n : null;
  if (seed.subject !== undefined || seed.date !== undefined) {
    facts.lastSubject = String(seed.subject || "").trim();
    facts.lastDate = String(seed.date || "").trim();
  } else {
    const log = await git(dir, ["log", "-1", "--format=%s%x09%cI", facts.tip], timeout);
    if (log && log.ok === true && String(log.out || "").trim()) {
      const [subject, date] = String(log.out).trim().split("\t");
      facts.lastSubject = String(subject || "").trim();
      facts.lastDate = String(date || "").trim();
    }
  }
  // THE TOUCHED FILES, in one read: `base...tip` is the diff from the merge base to the tip, which is exactly the set
  // the branch changed - and it costs one spawn rather than `merge-base` plus `diff`.
  const touched = await git(dir, ["diff", "--name-only", `${base}...${facts.tip}`], timeout);
  if (!touched || touched.ok !== true) return facts;
  const files = String(touched.out || "").split(/\r?\n/).map((f) => f.trim()).filter(Boolean);
  facts.files = files.length;
  if (!files.length) {
    facts.identical = true;
    facts.differing = 0;
    return facts;
  }
  // A pathspec list past this cap is refused rather than truncated: a partial comparison is not byte-identity.
  if (files.length > 400) return facts;
  const differing = await git(dir, ["diff", "--name-only", base, facts.tip, "--", ...files], timeout);
  if (!differing || differing.ok !== true) return facts;
  const rest = String(differing.out || "").split(/\r?\n/).map((f) => f.trim()).filter(Boolean);
  facts.differing = rest.length;
  facts.identical = rest.length === 0;
  // PATCH-EQUIVALENCE: `git cherry base tip` prints one line per commit tip has and base does not, `-` when a commit
  // with the same patch already sits on base (a rebase or cherry-pick landing). Every line `-` proves the work is on
  // base even when base moved those same files on afterwards and the byte-identity test above says they differ.
  if (facts.identical !== true) {
    const cherry = await git(dir, ["cherry", base, facts.tip], timeout);
    if (cherry && cherry.ok === true) {
      const lines = String(cherry.out || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      facts.equivalent = lines.length > 0 && lines.every((l) => l.startsWith("-"));
    }
  }
  return facts;
}

/**
 * A `cleanup/*` BRANCH'S MERGE TARGET, and whether that target carries the branch's work.
 *
 * The panel makes the child (`cleanup/<slug>-<stamp>-<rand>`, lib/cleanup-run.js) as a merge of the base line it was
 * cut from with the branch it preserves, so the FIRST PARENT of its tip IS the line it was cut from. One
 * `for-each-ref --contains` answers which refs still stand on that line (a SIBLING cleanup is excluded: two children
 * of one cut carry the same tree, so a sibling would prove anything; so is anything that is a PROPER ANCESTOR of the
 * child, which is the preserved side its own work was merged FROM), and the proof is the same byte-identity read the
 * sweep uses everywhere: every file the cleanup touched must be identical on the target's current tip.
 *
 * Answers `{ cut, target, targetSha, carries, files, differing, why }`. No carrier resolves, or a read that failed, is
 * `carries: false` with the sentence that says what was looked for - never a delete.
 */
export async function readCleanupCarriage({ dir = "", git, branch = "", tip = "", heads = [], remoteBranches = [], shas = {}, timeout = 20000 } = {}) {
  const out = { cut: "", target: "", targetSha: "", carries: false, files: null, differing: null, why: "its merge target was not read" };
  const name = String(branch || "").trim();
  const sha = String(tip || "").trim();
  if (!name || !sha || !dir || typeof git !== "function") return out;
  const parents = await git(dir, ["rev-list", "--parents", "-1", sha], timeout);
  if (!parents || parents.ok !== true) {
    out.why = "its tip could not be read, so the line it was cut from is unknown";
    return out;
  }
  const parts = String(parents.out || "").trim().split(/\s+/).filter(Boolean);
  out.cut = String(parts[1] || "").trim();
  if (!out.cut) {
    out.why = "its tip has no parent, so there is no line it was cut from to ask";
    return out;
  }
  const touched = await git(dir, ["diff", "--name-only", out.cut, sha], timeout);
  if (!touched || touched.ok !== true) {
    out.why = `the files it touched could not be read against ${sweepShort(out.cut)}`;
    return out;
  }
  const files = String(touched.out || "").split(/\r?\n/).map((f) => f.trim()).filter(Boolean);
  out.files = files.length;
  // WHICH REFS STILL STAND ON THAT LINE. One read for both namespaces; a branch may carry a slash, so the full refname
  // leads and the namespace is never guessed.
  const containing = await git(dir, ["for-each-ref", `--contains=${out.cut}`, "--format=%(refname)%09%(refname:short)"], timeout);
  if (!containing || containing.ok !== true) {
    out.why = `the refs standing on ${sweepShort(out.cut)} could not be read`;
    return out;
  }
  const names = [];
  for (const line of String(containing.out || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const [full, short] = line.split("\t");
    const ref = String(full || "").trim();
    const label = String(short || "").trim();
    if (!label) continue;
    if (ref.startsWith("refs/heads/")) {
      const key = label;
      if (key !== name && sweepNamespace(key) !== "cleanup") names.push({ label, key });
      continue;
    }
    // A remote ref's short name is `<remote>/<branch>`; the refs map is keyed by the BRANCH, so the remote is stripped
    // for the lookup while the label keeps it, because "origin/main" is what a reader needs to see.
    const remote = /^refs\/remotes\/([^/]+)\/(.+)$/.exec(ref);
    if (!remote || remote[2] === "HEAD") continue;
    const key = remote[2].trim();
    // A SIBLING CLEANUP IS NOT A MERGE TARGET. Two children cut from one line have the same tree, so a sibling proves
    // every file identical and would "prove" the work carried by a branch that is itself a container of the same work.
    if (key !== name && sweepNamespace(key) !== "cleanup") names.push({ label, key });
  }
  // The project's base line is asked first: it is the answer a reader expects, and the cheapest to recognise.
  const ordered = [...names].sort((a, b) => (/(^|\/)(main|master)$/.test(a.label) ? -1 : 0) - (/(^|\/)(main|master)$/.test(b.label) ? -1 : 0));
  let carrier = "";
  let carrierSha = "";
  let differing = null;
  for (const candidate of ordered) {
    const candidateSha = String(shas[String(candidate.key).toLowerCase()] || "").trim() || "";
    if (!candidateSha || candidateSha === sha) continue;
    // A REF ON THE PRESERVED SIDE IS NOT THE MERGE TARGET. The child is `merge(base, preserved)`, so the preserved
    // branch's tip is an ancestor of the child and its tree equals the child's whenever the merge added nothing - it
    // would "prove" the work carried by the very branch the work was preserved FROM. Anything that is a proper
    // ancestor of the child, other than the base commit itself, is on that side and is refused here.
    const ancestor = await git(dir, ["merge-base", "--is-ancestor", candidateSha, sha], timeout);
    if (ancestor && ancestor.ok === true && candidateSha !== out.cut) continue;
    if (files.length === 0) {
      carrier = candidate.label;
      carrierSha = candidateSha;
      differing = 0;
      break;
    }
    if (files.length > 400) break;
    const diff = await git(dir, ["diff", "--name-only", candidateSha, sha, "--", ...files], timeout);
    if (!diff || diff.ok !== true) continue;
    const rest = String(diff.out || "").split(/\r?\n/).map((f) => f.trim()).filter(Boolean);
    if (rest.length === 0) {
      carrier = candidate.label;
      carrierSha = candidateSha;
      differing = 0;
      break;
    }
    // The first candidate that was measured stands as the report's target even when it does not carry the work.
    if (!out.target) {
      out.target = candidate.label;
      out.targetSha = candidateSha;
      out.differing = rest.length;
    }
  }
  if (carrier) {
    out.target = carrier;
    out.targetSha = carrierSha;
    out.carries = true;
    out.differing = 0;
    out.why =
      files.length === 0
        ? `it touches no file of its own, and ${carrier} stands on the line it was cut from`
        : `every file it touched (${sweepPlural(files.length, "file", "files")}) is byte-identical on ${carrier}`;
    return out;
  }
  if (out.target) {
    out.why = `${out.differing} of the ${sweepPlural(files.length, "file", "files")} it touched differ on ${out.target}, the line it was cut from`;
    return out;
  }
  out.why = `the line it was cut from (${sweepShort(out.cut)}) resolves on no ref now, so no branch can be shown to carry its work`;
  return out;
}

/**
 * THE PER-BRANCH FACT CACHE, KEYED ON THE TWO COMMITS AND THE REF LISTING (queue row 1849).
 *
 * Every field `sweepFate` decides on is a FUNCTION OF TWO COMMIT IDS: the branch's tip and the base's tip. `ahead` is
 * `rev-list --count base..tip`; `files` is `diff --name-only base...tip`; `differing` re-diffs that set at the tip;
 * `identical` is whether the second diff emptied; the last subject and date are the tip commit's own. Not one of them
 * can differ for the same pair of commits, so an entry needs NO TTL and no clock: the only way the answer changes is a
 * sha moving, and a sha that moved is a key that misses.
 *
 * THE THIRD FIELD IS THE REF LISTING'S DIGEST, and it is what makes a cleanup/ row exact. A cleanup's carriage asks
 * refs OTHER than its own tip - which refs stand on the line it was cut from, and what sha each candidate carries - so
 * a branch tip and a base tip would not have caught the merge target moving underneath it. The digest is taken over
 * the same `for-each-ref` this read performs anyway (heads, remote branches and their objectnames), so a push, a
 * merge, a cut and a delete all move it. That is deliberately coarse: it is the price of an exact answer, and it costs
 * nothing on a warm read, which is the read that has to be fast.
 *
 * WHAT IS NOT CACHED: the tree, the dirty flag and the live-run fact. None of them is a function of a commit id (a
 * working tree moves without a sha moving), they are one `status` read per tree, and that read is the floor of the warm
 * answer - roughly eighty spawns on a checkout this size.
 *
 * A READ THAT DID NOT ANSWER IS NOT A FACT, so it is never stored: an unread field would otherwise stick to a branch
 * until a sha moved, and `identical: null` is what keeps a branch forever. Only a complete content read is stored, and
 * a cleanup's carriage only once its cut line resolved.
 */
const SWEEP_FACT_CACHE_DIRS = 8;
const SWEEP_FACT_CACHE_BRANCHES = 4000;
const sweepFactCache = new Map();

/** Drop every entry. The panel's process does not need this (an entry cannot go stale); a test starts clean with it. */
export function resetSweepFactCache() {
  sweepFactCache.clear();
}

/** The key of one branch's fact: `<tip>|<base sha>|<ref stamp>`. Lower-cased, because a ref name is not a
 *  case-sensitive fact on this host and neither is a sha's spelling. */
const sweepFactKey = (tip, baseSha, stamp) => `${collapse(tip)}|${collapse(baseSha)}|${String(stamp || "")}`;

/** The digest of one ref read: every local head, every remote branch, and the sha each one carries. Sorted, so two
 *  reads of the same refs answer the same string whatever order git listed them in. */
function sweepRefStamp(refs = {}) {
  const heads = [...(Array.isArray(refs.heads) ? refs.heads : [])].map(collapse).filter(Boolean).sort();
  const remotes = [...(Array.isArray(refs.remoteBranches) ? refs.remoteBranches : [])].map(collapse).filter(Boolean).sort();
  const shas = Object.entries(refs.shas && typeof refs.shas === "object" ? refs.shas : {})
    .map(([name, sha]) => `${collapse(name)}=${collapse(sha)}`)
    .sort();
  return createHash("sha1").update(`heads\n${heads.join("\n")}\nremotes\n${remotes.join("\n")}\nshas\n${shas.join("\n")}`).digest("hex");
}

/** The store one checkout's facts live in. The LAST DIRS READ are the ones kept: a panel sweeping one project at a
 *  time must not lose that project's entries to nine others' stale ones. */
function sweepFactStore(dir) {
  const key = collapse(dir);
  let held = sweepFactCache.get(key);
  if (held) {
    sweepFactCache.delete(key);
    sweepFactCache.set(key, held);
  } else {
    held = new Map();
    sweepFactCache.set(key, held);
  }
  while (sweepFactCache.size > SWEEP_FACT_CACHE_DIRS) sweepFactCache.delete(sweepFactCache.keys().next().value);
  return held;
}

/** Store one branch's answer under its key. The OLDEST entry leaves first when the cap is reached: a checkout with
 *  more branches than the cap is swept one read at a time, and dropping the whole map on the way in would make the
 *  cache answer nothing at all. */
function sweepFactPut(store, name, key, content, carriage) {
  if (!name || !key) return;
  if (!store.has(name) && store.size >= SWEEP_FACT_CACHE_BRANCHES) store.delete(store.keys().next().value);
  store.set(name, {
    key,
    fact: {
      tip: content.tip,
      ahead: content.ahead,
      files: content.files,
      differing: content.differing,
      identical: content.identical,
      lastSubject: content.lastSubject,
      lastDate: content.lastDate,
    },
    carriage: carriage
      ? { target: carriage.target, targetSha: carriage.targetSha, targetCarries: carriage.carries, targetWhy: carriage.why, targetFiles: carriage.files, targetDiffering: carriage.differing }
      : null,
  });
}

/**
 * THE FLEET READ: every local head of one checkout with the facts the rule asks, read once. Content is measured only
 * for the heads NO worktree stands on (a tree-held branch is kept by its tree, and the reading that matters is the
 * treeless one); `dirty` is measured for the trees, because a dirty tree is kept for its own reason.
 *
 * A TREELESS BRANCH WHOSE KEY IS HELD IS NOT MEASURED AGAIN (the cache above): its tip comes from this read's own
 * `for-each-ref`, which is the validator - a branch that moved is a different tip, a base that moved is a different
 * base, and any other ref that moved is a different stamp.
 *
 * `liveTrees` is the tree paths a live run holds - the panel's own `/api/jobs` answer, mapped by the caller, or a
 * fixture's. Callers that have no live-run evidence hand none: a TREELESS branch has no tree for a run to hold, and a
 * tree-held branch is kept by the tree fact whatever the run says.
 *
 * @returns `{ ok, why, base, dir, heads, trees, facts, counts, cache }`; `ok: false` means the reads refused and NOTHING may
 *          be pressed (an unread fleet is not an empty one). `cache` is `{ hit, miss }` over the treeless branches, so a
 *          reader can say which answer it was given instead of inferring it from a stopwatch.
 */
export async function readSweepFacts({ project = null, git, base = "", dirty = true, liveTrees = [], limit = 400, timeout = 20000 } = {}) {
  const dir = String(project?.path || "").trim();
  const wantedBase = String(base || "").trim() || "origin/main";
  const empty = { ok: false, why: "", base: wantedBase, dir, heads: [], trees: [], facts: [], counts: sweepCounts([]), cache: { hit: 0, miss: 0 } };
  if (!dir) return { ...empty, why: "the project has no path on this machine" };
  if (typeof git !== "function") return { ...empty, why: "no git reader was handed in" };
  const resolved = await git(dir, ["rev-parse", "--verify", "--quiet", `${wantedBase}^{commit}`], timeout);
  if (!resolved || resolved.ok !== true || !String(resolved.out || "").trim()) {
    return { ...empty, why: `the base ${wantedBase} does not resolve in ${dir}, so nothing can be compared to it` };
  }
  // THE BASE'S TIP IS HALF OF EVERY KEY, and this read already resolved it to check the base exists.
  const baseSha = String(resolved.out || "").trim().split(/\r?\n/).pop().trim();
  const refs = await readTurnoverRefs(project, { git, timeout });
  if (refs.ok !== true) return { ...empty, why: refs.why };
  const stamp = sweepRefStamp(refs);
  const store = sweepFactStore(dir);
  const listed = await git(dir, ["worktree", "list", "--porcelain"], timeout);
  if (!listed || listed.ok !== true) {
    return { ...empty, why: "git could not list the worktrees, so no branch can be shown to have none" };
  }
  const trees = worktreeBranches(String(listed.out || ""));
  const standing = new Map();
  for (const tree of trees) {
    if (tree.branch) standing.set(tree.branch.trim().toLowerCase(), tree.path);
  }
  const live = new Set((Array.isArray(liveTrees) ? liveTrees : []).map(normTreePath).filter(Boolean));
  const remotes = new Set((Array.isArray(refs.remoteBranches) ? refs.remoteBranches : []).map((r) => String(r).trim().toLowerCase()));
  // ONE READ FOR EVERY HEAD'S TIP, SUBJECT AND DATE. `for-each-ref` answers all three for every branch in one spawn,
  // which is what keeps a hundred-branch sweep at two reads a branch instead of four.
  const known = new Map();
  const headsRead = await git(dir, ["for-each-ref", "--format=%(refname:short)%09%(objectname)%09%(subject)%09%(committerdate:iso-strict)", "refs/heads"], timeout);
  if (headsRead && headsRead.ok === true) {
    for (const row of String(headsRead.out || "").split(/\r?\n/)) {
      const [name, tip, subject, date] = row.split("\t");
      if (!String(name || "").trim()) continue;
      known.set(String(name).trim(), { tip: String(tip || "").trim(), subject: String(subject || "").trim(), date: String(date || "").trim() });
    }
  }
  const wanted = (Array.isArray(refs.heads) ? refs.heads : []).slice(0, Math.max(1, Number(limit) || 400));
  // The fleet is read in small concurrent batches: the per-branch question is two or three git reads, and a hundred of
  // them one after another is a three-minute wait on this host. Order is kept: `Promise.all` answers in the input order.
  const batchSize = 8;
  let hits = 0;
  let misses = 0;
  const readOne = async (branch) => {
    const path = standing.get(String(branch).trim().toLowerCase()) || "";
    const fact = {
      branch,
      base: wantedBase,
      tree: Boolean(path),
      trees: path ? [path] : [],
      local: true,
      remote: remotes.has(String(branch).trim().toLowerCase()),
      run: path ? live.has(normTreePath(path)) : false,
      dirty: false,
      tip: "",
      ahead: null,
      files: null,
      differing: null,
      identical: null,
      equivalent: null,
      lastSubject: "",
      lastDate: "",
    };
    if (path) {
      if (dirty) {
        const status = await git(path, ["status", "--porcelain"], timeout);
        // A status that did not answer is NOT a clean tree: the fact stays unknown, and the tree fact already keeps it.
        fact.dirty = status && status.ok === true ? String(status.out || "").trim() !== "" : false;
        fact.dirtyRead = Boolean(status && status.ok === true);
      }
      return fact;
    }
    // THE KEY IS BUILT BEFORE THE FIRST SPAWN, out of what this read already holds: the tip the `for-each-ref` above
    // answered, the base's sha, and the ref listing's digest. A branch the ref listing gave no tip for cannot be keyed,
    // so it is measured and not stored - the read its own `rev-parse` performs is the only tip it has.
    const known1 = known.get(String(branch).trim()) || null;
    const candidate = String(known1?.tip || "").trim();
    const key = candidate ? sweepFactKey(candidate, baseSha, stamp) : "";
    const held = key ? store.get(collapse(branch)) : null;
    if (held && held.key === key) {
      Object.assign(fact, held.fact, held.carriage || {});
      hits += 1;
      return fact;
    }
    misses += 1;
    const content = await readBranchContent({ dir, git, base: wantedBase, branch, known: known1, timeout });
    Object.assign(fact, { tip: content.tip, ahead: content.ahead, files: content.files, differing: content.differing, identical: content.identical, equivalent: content.equivalent, lastSubject: content.lastSubject, lastDate: content.lastDate });
    let carriage = null;
    if (sweepNamespace(branch) === "cleanup" && content.identical !== true && content.tip) {
      carriage = await readCleanupCarriage({ dir, git, branch, tip: content.tip, heads: refs.heads, remoteBranches: refs.remoteBranches, shas: refs.shas || {}, timeout });
      Object.assign(fact, { target: carriage.target, targetSha: carriage.targetSha, targetCarries: carriage.carries, targetWhy: carriage.why, targetFiles: carriage.files, targetDiffering: carriage.differing });
    }
    // ONLY A COMPLETE ANSWER IS STORED (see the cache's header): a refused read is re-tried on the next sweep, and the
    // key is the tip the read actually measured, so the entry is filed under the commit it describes.
    if (content.tip && content.ahead !== null && content.files !== null && content.identical !== null && (!carriage || carriage.cut)) {
      sweepFactPut(store, collapse(branch), sweepFactKey(content.tip, baseSha, stamp), content, carriage);
    }
    return fact;
  };
  const facts = [];
  for (let i = 0; i < wanted.length; i += batchSize) {
    const batch = await Promise.all(wanted.slice(i, i + batchSize).map((branch) => readOne(branch).catch(() => null)));
    for (const fact of batch) if (fact) facts.push(fact);
  }
  for (const fact of facts) fact.fate = sweepFate(fact);
  return { ok: true, why: "", base: wantedBase, dir, heads: refs.heads || [], trees, facts, counts: sweepCounts(facts), cache: { hit: hits, miss: misses } };
}
