// One job, one tree: the ROW or the PHRASE decides, never words shared between two briefs.
//
// A SPAWN names a job, not a directory. The panel used to ask whether an unfinished tree's task text overlapped
// the new brief, and it cut a second tree only when the overlap was below a threshold. On 2026-11-30 that rule was
// measured three times in one hour: a `SPAWN AS <phrase>` line was placed in ANOTHER row's tree because the two
// briefs shared the words admin, agent, card, detail, fix and json, while the spelled phrase never cut a tree at
// all. Row 828's worker edited row 797's branch twice and row 818's landed branch once.
//
// A shared word is not a key. A row is, and a spelled phrase is:
//
//   ROW     the queue row a SPAWN carries names the tree its work went to (`row.worktree`). That tree is the
//           row's own work, whatever its directory is called and whatever a later brief says.
//   PHRASE  `SPAWN AS <phrase>` names ONE directory, `<phrase>-<tag>`. The tag is the six-hex identity every cut
//           draws (lib/jobs.js makeWorktree), so no second tree can carry that exact name in the project.
//
// The keys are consulted in that order:
//
//   * a key that names a tree a worker can use is REUSED, and the run starts in it (`existing: true`);
//   * a key that names a tree a worker cannot use is a REFUSAL that names the rule and the obstacle: a landed
//     branch, a live run holding it, a dirty or far-behind tree, a per-round review branch. Cutting a second tree
//     under the same key is the duplication this module exists to stop;
//   * a key that names no tree means a FRESH tree is cut. That is the first `SPAWN AS <phrase>`, and it is a
//     plain SPAWN whose row never had a tree.
//
// The new task's brief is accepted as `task` and deliberately never read. Two briefs for two jobs share ordinary
// English, and a matcher over those words is the defect this file was rewritten for.
//
// Everything here is pure: queue rows, board rows and job summaries in, a decision out. Nothing reads git, the
// store or the clock, so the rule is proved by its own test (test/spawn-reuse.test.js) without a repository.
import { LIVE_JOB_STATUS } from "./jobs.js";
import { jobTreePath } from "./job-trees.js";
// A per-round REVIEW branch is the reviewer's workspace in a coder/reviewer loop (queue row 323, case 2), never a
// tree to hand a new job: its commits are notes about another branch.
import { reviewRoundOf } from "./reuse-policy.js";
// The shape of a phrase, so the phrase key matches exactly the names a cut can carry.
import { isPhrase } from "./tree-slug.js";
// The ONE fitness sentence a cut refuses a tree with, read here so the reuse decision and the dry run word the same
// obstacle the same way. spawn-check.js imports nothing from this module, so this is not a cycle.
import { treeFitnessRefusal } from "./spawn-check.js";

export const normTree = (p) =>
  String(p ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();

const clean = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").trim();
const dirName = (p) => clean(p).split("/").filter(Boolean).pop() || "";

// A check's answer, in the shape lib/spawn-check.js `sentenceOf` renders. The spawner throws it with `check` set,
// so lib/assistant.js raises the same refusal card it raises for a held or unfit tree.
export const CHECK_REUSE = "reuse";
export const REUSE_RULES = Object.freeze({ ROW: "row", PHRASE: "phrase" });

// The exact directory a phrase names: the phrase, a hyphen, and the six-hex tag every cut draws.
export const PHRASE_TREE_RE = /-[0-9a-f]{6}$/i;

/** The matcher for one phrase's directory, or null when `phrase` is not a phrase. */
export function phraseTreeName(phrase) {
  const text = String(phrase ?? "").trim();
  return isPhrase(text) ? new RegExp(`^${text}-[0-9a-f]{6}$`, "i") : null;
}

// The board's own reading of a branch whose work is already on the base. It is the same line lib/reuse-policy.js
// draws, read here so a key pointing at a landed tree is refused rather than reused.
const landedVerdict = (verdict) => {
  const v = String(verdict || "").toUpperCase();
  return v.startsWith("MERGED") || v === "ON MAIN" || v === "ON BASE";
};

// A job whose tree the panel measured as gone. A store record of a removed tree still names a directory that is
// not there, so it must not make a phrase look like it still has a tree.
const treeGone = (job) => job?.tree?.exists === false || job?.completion?.treeExists === false;

// The facts for one path, from the board's row when it has one and from the store's runs in it either way. The
// board row wins for verdict and counts (it is a git measurement); the store is what says whether a run is live.
function factsAt(path, rows = [], jobs = []) {
  const at = normTree(path);
  if (!at) return null;
  const list = Array.isArray(rows) ? rows : [];
  const row = list.find((r) => r && normTree(r.path) === at) || null;
  const inTree = (Array.isArray(jobs) ? jobs : []).filter((j) => j && !treeGone(j) && normTree(jobTreePath(j)) === at);
  if (!row && !inTree.length) return null;
  const holderJob = inTree.find((j) => LIVE_JOB_STATUS.has(String(j.status || ""))) || null;
  const ahead = Number(row?.ahead);
  const dirty = Number(row?.dirty || 0) + Number(row?.untracked || 0);
  const branchFromJob = inTree.map((j) => String(j.branch || "").trim()).find(Boolean) || "";
  return {
    path: clean(row?.path || jobTreePath(inTree[0]) || path),
    branch: String(row?.branch || "").trim() || branchFromJob || null,
    verdict: String(row?.verdict || "").trim() || null,
    ahead: Number.isFinite(ahead) ? ahead : null,
    dirty: Number.isFinite(dirty) ? dirty : 0,
    live: row?.live === true || Boolean(holderJob),
    holder: holderJob ? { id: holderJob.id, thread: holderJob.thread || null, status: holderJob.status || null, runId: holderJob.runId || null } : null,
    released: String(row?.released || "").trim() || null,
    project: row?.project || null,
  };
}

// Whether a tree a key names may take a worker, and why not when it may not. `skip` is the answer for a directory
// that is not a worktree of this project at all (the project checkout, another project's tree, a released tree):
// it is not a reuse tree AND not an obstacle worth refusing on - the key simply names no tree here.
function treeStanding(tree, { project = null, mainBranch = "main" } = {}) {
  const at = normTree(tree.path);
  if (!at) return { skip: true, why: "it records no directory" };
  const base = String(mainBranch || "main").trim() || "main";
  const branch = String(tree.branch || "").trim();
  if (branch && normTree(branch) === normTree(base)) return { skip: true, why: `it is on ${base}, the project's base branch` };
  if (project?.path) {
    const root = normTree(project.path);
    if (!root || at === root || !at.startsWith(`${root}/`)) return { skip: true, why: `it is not a worktree of ${project.name || "this project"}` };
  }
  if (project?.name && tree.project && normTree(tree.project) !== normTree(project.name)) {
    return { skip: true, why: `it belongs to ${tree.project}` };
  }
  if (tree.released || String(tree.verdict || "").toUpperCase().startsWith("RELEASED")) return { skip: true, why: "it was released" };
  if (landedVerdict(tree.verdict)) return { landed: true, why: `its branch has landed (${tree.verdict})` };
  if (reviewRoundOf(branch)) return { review: true, why: `its branch ${branch} is a per-round review branch of another tree's work` };
  return { ok: true };
}

const reuseTreeOf = (facts) => ({
  path: facts.path,
  branch: facts.branch || null,
  commits: Number(facts.ahead) || 0,
  dirty: Number(facts.dirty) || 0,
  live: facts.live === true,
  holder: facts.holder || null,
  verdict: facts.verdict || null,
});

const WHERE = (tree) => `${tree.path}${tree.branch ? ` (${tree.branch})` : ""}`;
const HOLDER = (holder) =>
  holder
    ? `job ${holder.id}${holder.thread ? ` on thread ${holder.thread}` : ""}${holder.status ? `, ${holder.status}` : ""}`
    : "a live run";

// The reuse sentence and the refusal sentence, each in one place so the card, the origin record and the test read
// the same words.
function reuseNote(rule, { row, phrase, tree, mainBranch }) {
  const who = rule === REUSE_RULES.ROW ? `the tree row #${row.id} already had` : `the tree the phrase \`${phrase}\` already names`;
  const facts = [];
  if (tree.commits > 0) facts.push(`${tree.commits} commit${tree.commits === 1 ? "" : "s"} ahead of ${mainBranch}`);
  if (tree.dirty > 0) facts.push(`${tree.dirty} uncommitted file${tree.dirty === 1 ? "" : "s"}`);
  return `reused ${who}: ${WHERE(tree)} - a second tree was not cut${facts.length ? ` (${facts.join(", ")})` : ""}`;
}

function refuse({ rule, row, phrase, tree, kind, detail, holder = null, mainBranch = "main" }) {
  const subject =
    rule === REUSE_RULES.ROW
      ? `the ROW rule refused to cut a second tree: row #${row?.id ?? "(unnamed)"} already had the tree ${WHERE(tree)}`
      : `the PHRASE rule refused to cut a second tree: the phrase \`${phrase}\` already names the tree ${WHERE(tree)}`;
  let remedy;
  if (kind === "landed") {
    remedy =
      rule === REUSE_RULES.ROW
        ? `the row's work is on ${mainBranch} - close or requeue the row before another cut, because a landed tree is not a place for a new job`
        : `spell a different phrase for a new tree, or land and remove ${tree.path} first - one phrase names one tree`;
  } else if (kind === "review") {
    remedy = "a per-round review branch is not a job's tree - put the worker in the coder's tree, or spell a different phrase";
  } else if (kind === "held") {
    remedy = `wait for ${HOLDER(holder)} to end (or steer it), then re-issue - a second tree under the same ${rule} key is the duplication this rule exists to stop`;
  } else if (kind === "unfit") {
    remedy = `settle ${tree.path} first (commit or discard its files, or land or reset its branch), then re-issue - a second tree under the same ${rule} key is the duplication this rule stops`;
  } else {
    remedy = `settle ${tree.path} first, then re-issue`;
  }
  return {
    check: CHECK_REUSE,
    code: `reuse_${rule}_${kind}`,
    rule,
    tree: { path: tree.path, branch: tree.branch || null },
    holder: holder || null,
    reason: `${subject}, and ${detail}`,
    remedy,
  };
}

// Whether a row is a tree a second job could join, and why not when it is not. Returns null for "not a
// candidate"; an object describing the tree when it is one. The pre-flight route (lib/assistant.js `spawnCheck`)
// reads this to say what a named tree still holds; it is not the reuse KEY (that is `reuseDecision` above).
export function unfinishedTree(row = {}, { project = null, mainBranch = "main" } = {}) {
  const branch = String(row.branch || "").trim();
  const at = normTree(row.path);
  if (!at || !branch) return null;
  // The project's own checkout is not a worktree: a run there edits the tree the reader has open, and
  // `existing` on it is a different decision the caller makes explicitly.
  if (normTree(branch) === normTree(mainBranch)) return null;
  if (project?.path) {
    const root = normTree(project.path);
    if (at === root) return null;
    // Only a tree INSIDE the project is this project's business. A comparison tree a lander cut under a scratch
    // directory, or a tree of another project that happens to carry the same words, is not a place to put this job.
    if (!at.startsWith(`${root}/`)) return null;
  }
  if (project?.name && row.project && normTree(row.project) !== normTree(project.name)) return null;
  if (String(row.released || "").trim()) return null;
  const verdict = String(row.verdict || "").toUpperCase();
  // A MERGED verdict is the board saying its work is on main, and NO COMMITS is a branch with nothing of its own:
  // neither is unfinished, and a second job started in either would be a job in a tree nobody is waiting on. The
  // absence of a verdict is not MERGED - a row that has only been through the cheap scan carries none.
  if (verdict.startsWith("MERGED") || verdict === "ON MAIN" || verdict === "ON BASE" || verdict === "NO COMMITS" || verdict === "NO COMMITS?") return null;
  const ahead = Number(row.ahead);
  const commits = Number.isFinite(ahead) ? ahead : 0;
  const dirty = Number(row.dirty || 0) + Number(row.untracked || 0);
  const live = row.live === true;
  if (!(commits > 0 || dirty > 0 || live || verdict.startsWith("UNMERGED"))) return null;
  return { path: row.path, branch, commits, dirty, live };
}

// Every tree path a key could name, so the spawner measures fitness only for those (usually one, never all the
// project's trees). The rule itself stays in this module: a caller that re-derived the phrase's directory would be
// a second copy of the key.
export function reuseKeyPaths({ phrase = "", row = null, rows = [], jobs = [] } = {}) {
  const out = [];
  const rowPath = row && Number(row.id) > 0 ? String(row.worktree || "").trim() : "";
  if (rowPath) out.push(clean(rowPath));
  const re = phraseTreeName(phrase);
  if (re) {
    for (const r of Array.isArray(rows) ? rows : []) if (r?.path && re.test(dirName(r.path))) out.push(clean(r.path));
    for (const j of Array.isArray(jobs) ? jobs : []) {
      if (treeGone(j)) continue;
      const p = jobTreePath(j);
      if (p && re.test(dirName(p))) out.push(clean(p));
    }
  }
  return [...new Set(out.filter(Boolean))];
}

// The trees a phrase names, board rows first and store records second, one facts object per path.
function phraseMatches(phrase, rows = [], jobs = []) {
  const re = phraseTreeName(phrase);
  if (!re) return [];
  const paths = [];
  for (const r of Array.isArray(rows) ? rows : []) if (r?.path && re.test(dirName(r.path))) paths.push(clean(r.path));
  for (const j of Array.isArray(jobs) ? jobs : []) {
    if (treeGone(j)) continue;
    const p = jobTreePath(j);
    if (p && re.test(dirName(p))) paths.push(clean(p));
  }
  return [...new Set(paths)].map((p) => factsAt(p, rows, jobs)).filter(Boolean);
}

const unfitOf = (unfit, tree) => (typeof unfit === "function" ? String(unfit(tree) || "").trim() : "");

// THE FITNESS MEASUREMENT a reuse decision reads, and the sentence a measured tree is refused with. Both live here so
// the cut (lib/features/spawn.js) and the dry run (lib/assistant.js `spawnLineCheck`) ask the spawner's own question
// with one implementation: the paths come from `reuseKeyPaths`, each is measured by the store's `treeFitness`, and
// `unfitSentence` words the obstacle from the SAME `treeFitnessRefusal` the cut refuses with.
//
// A tree git cannot read is not measured, and an unmeasured tree is not refused - a read that failed says nothing
// about the tree, and refusing on it would stop a cut the cut itself would allow.
export async function measureKeyTrees({ jobs, paths = [], mainBranch = "main" } = {}) {
  const fit = new Map();
  const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  if (typeof jobs?.treeFitness !== "function") return fit;
  for (const path of Array.isArray(paths) ? paths : []) {
    try {
      const state = await jobs.treeFitness(path, { mainBranch });
      fit.set(norm(path), state);
    } catch {
      /* an unreadable tree is not measured, and an unmeasured tree is not refused */
    }
  }
  return fit;
}

/** The obstacle one measured tree states, in the words the reuse sentence carries. Empty when it is fit to take a worker. */
export function unfitSentence(state, { tree = {}, mainBranch = "main" } = {}) {
  if (!state) return "";
  if (state.read === false) return "git could not read the tree, so its state cannot be checked";
  const refusal = treeFitnessRefusal({ path: tree.path, branch: tree.branch, dirty: state.dirty, behind: state.behind, ahead: state.ahead, main: mainBranch, mainRef: state.mainRef });
  if (!refusal) return "";
  return refusal.code === "tree_dirty"
    ? `${state.dirty} uncommitted file${state.dirty === 1 ? "" : "s"}`
    : `${Number(state.behind).toLocaleString("en-US")} commits behind ${state.mainRef || mainBranch}`;
}

/**
 * What a cut should do, decided by the ROW and then by the PHRASE and by nothing else.
 *
 *   { reuse: <tree>, rule: "row"|"phrase", note }   run in that tree, no second tree cut
 *   { reuse: null, refusal: <check>, note }          the key names a tree that cannot take a worker
 *   { reuse: null, refusal: null, note }             no key names a tree: cut a fresh one
 *
 * `task` is the brief, accepted for the caller's own symmetry and never read: the measured defect was a matcher
 * over the words two briefs share, so the brief is not an input to the decision. `unfit(tree)` is the optional
 * fitness measurement the cut hands in (a dirty tree, a base main has left behind); a tree it refuses is a
 * refusal, never a silent fresh cut, because the key already names it.
 */
export function reuseDecision({ task = "", phrase = "", row = null, rows = [], jobs = [], project = null, mainBranch = "main", unfit = null } = {}) {
  // The brief is not a key. It stays in the signature so a caller cannot mistake its absence for a rule, and so
  // this line can say so where the old matcher used to read it.
  void task;
  const base = String(mainBranch || "main").trim() || "main";
  const rowList = Array.isArray(rows) ? rows : [];
  const jobList = Array.isArray(jobs) ? jobs : [];
  const rowTask = row && Number(row.id) > 0 ? row : null;
  const spelled = String(phrase ?? "").trim();
  const notes = [];
  // What the row key already said, before a phrase sentence is added: a row whose recorded tree is gone is a fact
  // the card should carry, not a remark the reuse note overwrites.
  const said = () => (notes.length ? `${notes.join("; ")}; ` : "");

  // 1. THE ROW. The queue row's own record names the tree its work went to.
  if (rowTask && String(rowTask.worktree || "").trim()) {
    const facts = factsAt(rowTask.worktree, rowList, jobList);
    if (!facts) {
      notes.push(`row #${rowTask.id}'s recorded tree ${clean(rowTask.worktree)} is no longer on the board or in the job store, so it names nothing to reuse`);
    } else {
      const standing = treeStanding(facts, { project, mainBranch: base });
      const tree = reuseTreeOf(facts);
      if (standing.ok) {
        if (tree.live) {
          return {
            reuse: null,
            rule: REUSE_RULES.ROW,
            refusal: refuse({ rule: REUSE_RULES.ROW, row: rowTask, phrase: spelled, tree, kind: "held", detail: `a live run holds it (${HOLDER(tree.holder)})`, holder: tree.holder, mainBranch: base }),
            note: "",
            candidates: [],
            skipped: [],
          };
        }
        const why = unfitOf(unfit, tree);
        if (why) {
          return {
            reuse: null,
            rule: REUSE_RULES.ROW,
            refusal: refuse({ rule: REUSE_RULES.ROW, row: rowTask, phrase: spelled, tree, kind: "unfit", detail: `it cannot take a new worker: ${why}`, mainBranch: base }),
            note: "",
            candidates: [],
            skipped: [{ ...tree, why }],
          };
        }
        return {
          reuse: { ...tree, rule: REUSE_RULES.ROW },
          rule: REUSE_RULES.ROW,
          refusal: null,
          note: reuseNote(REUSE_RULES.ROW, { row: rowTask, phrase: spelled, tree, mainBranch: base }),
          candidates: [{ ...tree, rule: REUSE_RULES.ROW }],
          skipped: [],
        };
      }
      if (standing.landed || standing.review) {
        const kind = standing.landed ? "landed" : "review";
        return {
          reuse: null,
          rule: REUSE_RULES.ROW,
          refusal: refuse({ rule: REUSE_RULES.ROW, row: rowTask, phrase: spelled, tree, kind, detail: standing.why, mainBranch: base }),
          note: "",
          candidates: [],
          skipped: [],
        };
      }
      // A directory that is not a worktree here (the checkout, another project, a released tree) is not a tree the
      // row HAS. Say so and let the phrase, or a fresh cut, place the work. The project's own checkout is the ordinary
      // "worked in place" row, not a surprise worth a note on every re-issue.
      const checkout = Boolean(project?.path) && normTree(rowTask.worktree) === normTree(project.path);
      if (!checkout) notes.push(`row #${rowTask.id}'s recorded directory ${clean(rowTask.worktree)} is not a worktree of this project (${standing.why}), so the row has no tree here`);
    }
  }

  // 2. THE PHRASE. One camelCase token names one directory, `<phrase>-<tag>`.
  if (spelled) {
    for (const facts of phraseMatches(spelled, rowList, jobList)) {
      const standing = treeStanding(facts, { project, mainBranch: base });
      const tree = reuseTreeOf(facts);
      if (standing.ok) {
        if (tree.live) {
          return {
            reuse: null,
            rule: REUSE_RULES.PHRASE,
            refusal: refuse({ rule: REUSE_RULES.PHRASE, row: rowTask, phrase: spelled, tree, kind: "held", detail: `a live run holds it (${HOLDER(tree.holder)})`, holder: tree.holder, mainBranch: base }),
            note: "",
            candidates: [],
            skipped: [],
          };
        }
        const why = unfitOf(unfit, tree);
        if (why) {
          return {
            reuse: null,
            rule: REUSE_RULES.PHRASE,
            refusal: refuse({ rule: REUSE_RULES.PHRASE, row: rowTask, phrase: spelled, tree, kind: "unfit", detail: `it cannot take a new worker: ${why}`, mainBranch: base }),
            note: "",
            candidates: [],
            skipped: [{ ...tree, why }],
          };
        }
        return {
          reuse: { ...tree, rule: REUSE_RULES.PHRASE },
          rule: REUSE_RULES.PHRASE,
          refusal: null,
          note: `${said()}${reuseNote(REUSE_RULES.PHRASE, { row: rowTask, phrase: spelled, tree, mainBranch: base })}`,
          candidates: [{ ...tree, rule: REUSE_RULES.PHRASE }],
          skipped: [],
        };
      }
      if (standing.landed || standing.review) {
        const kind = standing.landed ? "landed" : "review";
        return {
          reuse: null,
          rule: REUSE_RULES.PHRASE,
          refusal: refuse({ rule: REUSE_RULES.PHRASE, row: rowTask, phrase: spelled, tree, kind, detail: standing.why, mainBranch: base }),
          note: "",
          candidates: [],
          skipped: [],
        };
      }
      // A match that is not a worktree of this project (a same-named tree of another project) is not this key's
      // tree. Keep looking; a phrase that names nothing here cuts one.
    }
  }

  return { reuse: null, rule: null, refusal: null, note: notes.join("; "), candidates: [], skipped: [] };
}
