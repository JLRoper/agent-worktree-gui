// One job, one tree: the ROW is a PREFERENCE and the PHRASE is a KEY, never words shared between two briefs.
//
// A SPAWN names a job, not a directory. The panel used to ask whether an unfinished tree's task text overlapped
// the new brief, and it cut a second tree only when the overlap was below a threshold. On 2026-11-30 that rule was
// measured three times in one hour: a `SPAWN AS <phrase>` line was placed in ANOTHER row's tree because the two
// briefs shared the words admin, agent, card, detail, fix and json, while the spelled phrase never cut a tree at
// all. Row 828's worker edited row 797's branch twice and row 818's landed branch once.
//
// A shared word is not a key. A row is, and a spelled phrase is:
//
//   ROW     the queue row a SPAWN carries records the trees its work went to. `worktree` is its CURRENT tree and
//           `trees` / `threadTrees` are the ones it passed through, so a row owns SEVERAL trees over its life and
//           the current one is a convenience field, not the whole truth. Reuse is a preference: a tree of the row
//           that can take the job is used, and one that cannot is LEFT with its reason on the card and the cut
//           goes on (reader decision, 2026-12-04, queue row 935). A row's work is not refused a new tree merely
//           because its old one landed, was held by a live run or went stale.
//   PHRASE  `SPAWN AS <phrase>` names ONE directory, `<phrase>-<tag>`. The tag is the six-hex identity every cut
//           draws (lib/jobs.js makeWorktree), so no second tree can carry that exact name in the project. This key
//           NEVER softens: a phrase that already names a tree a worker cannot use is a REFUSAL, because one phrase
//           must not resolve to two trees.
//
// The keys are consulted in that order:
//
//   * the ROW's usable tree is REUSED, and the run starts in it (`existing: true`);
//   * a phrase that names a usable tree is REUSED the same way;
//   * a phrase that names a tree a worker cannot use is a REFUSAL that names the obstacle: a landed branch, a live
//     run holding it, a dirty or far-behind tree, a per-round review branch;
//   * no usable tree means a FRESH tree is cut, with the row's left trees and the spent phrase named on the note.
//     A phrase that the ROW itself just left is the exception: the family is spent, so the fresh tree is named from
//     the row's title (`phrase: null`) rather than refusing the row that owns it.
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
import { holdsNothingOf, reviewRoundOf } from "./reuse-policy.js";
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
//
// GIT'S OWN COUNTS WIN OVER THE ROW'S (queue rows 952 and 1817): `answer` is the caller's measurement of this path
// (`measureKeyTrees` -> `jobs.treeFitness`). The scanned row is a cheap read that can say NO COMMITS with `ahead: 0`
// and `dirty: 0` a minute after a worker committed, and the empty-tree rule reads exactly those two numbers - so on
// a stale row it would cut a fresh tree beside work it claimed was not there. An answer that could not measure a
// count (`ahead: null`) leaves that count UNMEASURED, never zero.
function factsAt(path, rows = [], jobs = [], answer = null) {
  const at = normTree(path);
  if (!at) return null;
  const list = Array.isArray(rows) ? rows : [];
  const row = list.find((r) => r && normTree(r.path) === at) || null;
  const inTree = (Array.isArray(jobs) ? jobs : []).filter((j) => j && !treeGone(j) && normTree(jobTreePath(j)) === at);
  if (!row && !inTree.length) return null;
  const holderJob = inTree.find((j) => LIVE_JOB_STATUS.has(String(j.status || ""))) || null;
  const counted = answer && typeof answer === "object" ? answer : null;
  // A COUNT NOBODY MEASURED IS NULL, NOT ZERO (queue row 1817): `Number(null)` is 0, and a tree whose commits were
  // never counted would read as an empty tree and have a fresh one cut beside it.
  const saidAhead = counted ? counted.ahead : row?.ahead;
  const ahead = saidAhead === null || saidAhead === undefined || saidAhead === "" ? NaN : Number(saidAhead);
  const dirty = counted ? Number(counted.dirty) || 0 : Number(row?.dirty || 0) + Number(row?.untracked || 0);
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

// Every tree a queue row records, its CURRENT one first. A row is not one tree: `worktree` moves with the newest
// run, `trees` is the history a caller writes ({path, branch, kind, reason, at}, newest last) and `threadTrees` is
// the tree each agent of the row ran in. The reader's model (2026-12-04) is a task holding several worktrees at
// once, so the decision asks each recorded tree in turn instead of treating `worktree` as the row's only tree.
function rowTreeCandidates(row) {
  const out = [];
  const add = (path, branch = null, current = false) => {
    const p = clean(path);
    if (!p) return;
    if (out.some((t) => normTree(t.path) === normTree(p))) return;
    out.push({ path: p, branch: String(branch ?? "").trim() || null, current });
  };
  add(row?.worktree, null, true);
  const history = Array.isArray(row?.trees) ? row.trees : [];
  for (let i = history.length - 1; i >= 0; i -= 1) add(history[i]?.path, history[i]?.branch);
  const byThread = row?.threadTrees && typeof row.threadTrees === "object" ? row.threadTrees : {};
  for (const at of Object.values(byThread)) add(at?.path, at?.branch);
  return out;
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
  // A TREE THAT HOLDS NOTHING IS NOT A TREE TO GO INTO (queue row 1817). No commit of its own, nothing uncommitted,
  // no live run: there is no work here to re-issue, and handing a new row this tree is what the landed guard then
  // refused a beat later - the plain line was re-pointed here and told to write itself without the IN it never had.
  // So the ROW treats such a tree as ABSENT and the cut makes a fresh one; a tree that HOLDS COMMITS is a re-issue
  // and is still reused, with the read-before-overwrite brief. `holdsNothingOf` demands a measured zero, so a tree
  // whose commits nobody counted is never cut over.
  if (holdsNothingOf(tree)) return { empty: true, why: "it holds no commit of its own and nothing uncommitted, so this is a FIRST cut rather than a re-issue" };
  return { ok: true };
}

const reuseTreeOf = (facts) => ({
  path: facts.path,
  branch: facts.branch || null,
  // NULL, NOT 0, WHEN NOBODY COUNTED (queue row 1817). A tree whose commits were never measured is not an empty tree:
  // `holdsNothingOf` (lib/reuse-policy.js) reads the difference, and the cut must never make a fresh tree beside one
  // it could not measure.
  commits: Number.isFinite(facts.ahead) ? Number(facts.ahead) : null,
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

// The refusal sentence the PHRASE key raises, in one place so the card, the origin record and the test read the
// same words. Only the PHRASE refuses now: the ROW is a preference, and a tree of the row that cannot take the job
// is left with its reason on the note while the cut goes on (reader decision, 2026-12-04).
function refuse({ phrase, tree, kind, detail, holder = null }) {
  const subject = `the PHRASE rule refused to cut a second tree: the phrase \`${phrase}\` already names the tree ${WHERE(tree)}`;
  let remedy;
  if (kind === "landed") {
    remedy = `spell a different phrase for a new tree, or land and remove ${tree.path} first - one phrase names one tree`;
  } else if (kind === "review") {
    remedy = "a per-round review branch is not a job's tree - put the worker in the coder's tree, or spell a different phrase";
  } else if (kind === "held") {
    remedy = `wait for ${HOLDER(holder)} to end (or steer it), then re-issue - one phrase names one tree`;
  } else if (kind === "unfit") {
    remedy = `the tree is too far behind its base for a worker (a base main left far behind is the one fitness refusal left), so cut the work in a FRESH tree under a different phrase, or land or reset ${tree.path} first - one phrase names one tree`;
  } else {
    remedy = `settle ${tree.path} first, then re-issue`;
  }
  return {
    check: CHECK_REUSE,
    code: `reuse_phrase_${kind}`,
    rule: REUSE_RULES.PHRASE,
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
  if (row && Number(row.id) > 0) for (const tree of rowTreeCandidates(row)) out.push(clean(tree.path));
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
function phraseMatches(phrase, rows = [], jobs = [], readOf = null) {
  const re = phraseTreeName(phrase);
  if (!re) return [];
  const paths = [];
  for (const r of Array.isArray(rows) ? rows : []) if (r?.path && re.test(dirName(r.path))) paths.push(clean(r.path));
  for (const j of Array.isArray(jobs) ? jobs : []) {
    if (treeGone(j)) continue;
    const p = jobTreePath(j);
    if (p && re.test(dirName(p))) paths.push(clean(p));
  }
  return [...new Set(paths)].map((p) => factsAt(p, rows, jobs, typeof readOf === "function" ? readOf(p) : null)).filter(Boolean);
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

/**
 * The obstacle one measured tree states, in the words the reuse sentence carries. Empty when it is fit to take a
 * worker, which now includes every dirty tree that is not stale (queue row 989: uncommitted files are a WARNING at
 * the cut, named there, and the worker is briefed to read them before it overwrites anything).
 */
export function unfitSentence(state, { tree = {}, mainBranch = "main" } = {}) {
  if (!state) return "";
  if (state.read === false) return "git could not read the tree, so its state cannot be checked";
  const refusal = treeFitnessRefusal({ path: tree.path, branch: tree.branch, dirty: state.dirty, behind: state.behind, ahead: state.ahead, main: mainBranch, mainRef: state.mainRef });
  if (!refusal) return "";
  return `${Number(state.behind).toLocaleString("en-US")} commits behind ${state.mainRef || mainBranch}`;
}

/**
 * What a cut should do, decided by the ROW and then by the PHRASE and by nothing else.
 *
 * The ROW is a PREFERENCE (reader decision 2026-12-04, queue row 935): the first tree the row records that can take
 * the worker is reused, and a tree it cannot take the work into is LEFT, named on the note with its reason. The
 * obstacles that used to refuse the row - a landed branch, a per-round review branch, a live run in the tree, a
 * tree the fitness gate refuses - now hand the row off to a fresh tree, because a task may hold several worktrees
 * and its current one is a convenience field rather than the whole truth.
 *
 * The PHRASE is a KEY and never softens: one phrase names one tree, so a phrase that names a tree a worker cannot
 * use is a REFUSAL. The single exception is the phrase that names a tree the ROW itself just left: that family is
 * spent, and the hand-off cut is named from the row's title instead of refusing the row that owns it.
 *
 *   { reuse: <tree>, rule: "row"|"phrase", note }         run in that tree, no second tree cut
 *   { reuse: null, refusal: <check>, note: "" }           the PHRASE names a tree that cannot take a worker
 *   { reuse: null, refusal: null, note, phrase, left }    cut a fresh one. `phrase` is the name the cut may carry
 *                                                         (null means the row's title names it) and `left` is the
 *                                                         trees passed over, each {path, branch, kind, why}
 *
 * `task` is the brief, accepted for the caller's own symmetry and never read: the measured defect was a matcher
 * over the words two briefs share, so the brief is not an input to the decision. `unfit(tree)` is the optional
 * fitness measurement the cut hands in (a dirty tree, a base main has left behind). `measured(tree)` is the same
 * measurement's COUNTS, and it is what decides whether a tree holds nothing (queue row 1817): the board's scanned
 * row can read NO COMMITS with `ahead: 0` a minute after a worker committed, and a fresh tree cut beside that work
 * on a stale count is the one thing the empty-tree rule must never do.
 */
export function reuseDecision({ task = "", phrase = "", row = null, rows = [], jobs = [], project = null, mainBranch = "main", unfit = null, measured = null } = {}) {
  // The brief is not a key. It stays in the signature so a caller cannot mistake its absence for a rule, and so
  // this line can say so where the old matcher used to read it.
  void task;
  const base = String(mainBranch || "main").trim() || "main";
  const rowList = Array.isArray(rows) ? rows : [];
  const jobList = Array.isArray(jobs) ? jobs : [];
  const rowTask = row && Number(row.id) > 0 ? row : null;
  const spelled = String(phrase ?? "").trim();
  // THE MEASURED COUNTS, once per path (queue row 1817): `measured(path)` is the caller's `jobs.treeFitness` answer
  // for that directory, and `factsAt` reads its counts in place of the scanned row's. A caller that hands none in
  // (`null`) leaves the decision reading the row, which is the cheap read and the one row 1817 was measured on.
  const readOf = typeof measured === "function" ? measured : null;
  const countOf = (p) => (readOf ? readOf(clean(p)) : null);
  const notes = [];
  // The trees the decision passed over: the row's own first, then a phrase tree that cannot take the worker. A
  // fresh cut carries them on its note so a reader sees what was left and why, and a caller can append them to the
  // row's `trees` history.
  const left = [];
  const leftPaths = new Set();
  const leave = (tree, kind, why) => {
    left.push({ ...tree, kind, why });
    leftPaths.add(normTree(tree.path));
  };
  // What the row key already said, before a phrase sentence is added: a row whose recorded tree is gone is a fact
  // the card should carry, not a remark the reuse note overwrites.
  const said = () => (notes.length ? `${notes.join("; ")}; ` : "");

  // 1. THE ROW, as a preference. Every tree the row records is asked in turn - its current tree first, then the
  //    history - and the first one that can take the worker wins. A tree that cannot is LEFT with its reason and the
  //    decision carries on; only a project mismatch or a directory that is not a worktree here is skipped silently.
  if (rowTask) {
    for (const candidate of rowTreeCandidates(rowTask)) {
      const facts = factsAt(candidate.path, rowList, jobList, countOf(candidate.path));
      if (!facts) {
        if (candidate.current) notes.push(`row #${rowTask.id}'s recorded tree ${candidate.path} is no longer on the board or in the job store, so it names nothing to reuse`);
        continue;
      }
      const standing = treeStanding(facts, { project, mainBranch: base });
      const tree = reuseTreeOf(facts);
      if (standing.ok) {
        if (tree.live) {
          leave(tree, "held", `a live run holds it (${HOLDER(tree.holder)})`);
          continue;
        }
        const why = unfitOf(unfit, tree);
        if (why) {
          leave(tree, "unfit", why);
          continue;
        }
        return {
          reuse: { ...tree, rule: REUSE_RULES.ROW },
          rule: REUSE_RULES.ROW,
          refusal: null,
          note: reuseNote(REUSE_RULES.ROW, { row: rowTask, phrase: spelled, tree, mainBranch: base }),
          phrase: null,
          candidates: [{ ...tree, rule: REUSE_RULES.ROW }],
          skipped: [],
          left: [...left],
        };
      }
      if (standing.landed || standing.review || standing.empty) {
        leave(tree, standing.landed ? "landed" : standing.review ? "review" : "empty", standing.why);
        continue;
      }
      // A directory that is not a worktree here (the checkout, another project, a released tree) is not a tree the
      // row HAS. Say so and let the phrase, or a fresh cut, place the work. The project's own checkout is the ordinary
      // "worked in place" row, not a surprise worth a note on every re-issue.
      const checkout = Boolean(project?.path) && normTree(candidate.path) === normTree(project.path);
      if (candidate.current && !checkout) notes.push(`row #${rowTask.id}'s recorded directory ${candidate.path} is not a worktree of this project (${standing.why}), so the row has no tree here`);
    }
  }

  // 2. THE PHRASE. One camelCase token names one directory, `<phrase>-<tag>`, and the key never softens. A phrase
  //    that names a tree the ROW already left is the exception: the family is spent, so the hand-off cut takes the
  //    row's title instead of refusing the row that owns the tree.
  let spent = null;
  if (spelled) {
    for (const facts of phraseMatches(spelled, rowList, jobList, countOf)) {
      const standing = treeStanding(facts, { project, mainBranch: base });
      const tree = reuseTreeOf(facts);
      const owned = leftPaths.has(normTree(tree.path));
      // THE PHRASE STILL NAMES AN EMPTY TREE IT WAS GIVEN (queue row 1817). The ROW treats a tree that holds nothing
      // as absent and cuts fresh; a phrase is the key the reader spelled, so the directory it names IS the tree the
      // line asked for and reusing it keeps the promise `SPAWN AS <phrase>` has always made (a second dispatch of one
      // phrase goes back into the tree that phrase already names). The exception is the row's OWN empty tree, which
      // the row loop above just left: reusing it would re-point the line into the very tree the cut decided to leave,
      // so that one is `spent` below and the row's title names the fresh cut.
      if (standing.empty && owned) {
        spent = { path: tree.path, branch: tree.branch || null, kind: "empty", why: standing.why };
        continue;
      }
      const usable = standing.empty ? { ok: true } : standing;
      let kind = null;
      let detail = "";
      if (!usable.ok) {
        // A match that is not a worktree of this project (a same-named tree of another project) is not this key's
        // tree. Keep looking; a phrase that names nothing here cuts one.
        if (!(usable.landed || usable.review)) continue;
        kind = usable.landed ? "landed" : "review";
        detail = usable.why;
      } else if (tree.live) {
        kind = "held";
        detail = `a live run holds it (${HOLDER(tree.holder)})`;
      } else {
        const why = unfitOf(unfit, tree);
        if (!why) {
          return {
            reuse: { ...tree, rule: REUSE_RULES.PHRASE },
            rule: REUSE_RULES.PHRASE,
            refusal: null,
            note: `${said()}${reuseNote(REUSE_RULES.PHRASE, { row: rowTask, phrase: spelled, tree, mainBranch: base })}`,
            phrase: null,
            candidates: [{ ...tree, rule: REUSE_RULES.PHRASE }],
            skipped: [],
            left: [...left],
          };
        }
        kind = "unfit";
        detail = why;
      }
      if (owned) {
        spent = { path: tree.path, branch: tree.branch || null, kind, why: detail };
        continue;
      }
      return {
        reuse: null,
        rule: REUSE_RULES.PHRASE,
        refusal: refuse({ phrase: spelled, tree, kind, detail, holder: tree.holder }),
        note: "",
        phrase: null,
        candidates: [],
        skipped: kind === "unfit" ? [{ ...tree, why: detail }] : [],
        left: [],
      };
    }
  }

  // 3. A FRESH TREE. The note says what was left and why, and `phrase` says what may name the cut: the phrase the
  //    line spelled, unless that family is spent, in which case the row's own title names the new tree.
  const parts = [...notes];
  if (left.length && rowTask) {
    const first = left[0];
    const rest = left.length > 1 ? `, and ${left.length - 1} more tree${left.length === 2 ? "" : "s"} it records cannot take it either` : "";
    parts.push(`row #${rowTask.id}'s tree ${WHERE(first)} cannot take the job (${first.why})${rest}, so a fresh tree is cut beside it`);
  }
  if (spent) parts.push(`the phrase \`${spelled}\` keeps naming ${spent.path} (${spent.why}), one phrase names one tree, so the fresh tree is named from the row's own title`);
  return {
    reuse: null,
    rule: null,
    refusal: null,
    note: parts.join("; "),
    phrase: spent ? null : spelled || null,
    candidates: [],
    skipped: left.filter((tree) => tree.kind === "unfit").map((tree) => ({ ...tree, why: tree.why })),
    left,
  };
}
