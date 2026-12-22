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
import { releasedEntry, turnoverBranchesOf } from "./project-turnover.js";
// THE ORPHAN RULE IS THE PAGE'S, read here for its global (the load contract public/core/collision-history.js and
// lib/collision-book.js already use): a branch that exists only on the remote, with no worktree, no local head, no
// live run and nothing uncommitted, is not a container in use. One rule, both sides.
import "../public/core/orphan-containers.js";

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

