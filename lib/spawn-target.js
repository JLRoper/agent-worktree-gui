// A SPAWN IN line names a tree by PATH — and the panel renames a finished run's worktree directory and its
// branch after the thread's own title (`renameWorktree` in server.js). The slug is rebuilt by that rename; the
// six-hex tag is kept. So a path the reader typed yesterday, or the assistant wrote down when the worker
// finished, stops existing while the tree it named is still standing one directory over. This module is the
// second question a spawn asks before it refuses: not "is that a directory" but "which tree of that project is
// the one you meant".
//
// It will not guess. Exactly one match is used, and the card says which tree and what tied the want to it;
// several is a refusal that names every candidate; none keeps the refusal the panel always gave. And the tree
// it picks is stat()-ed as a directory before it is handed back, so a match read out of a worktree list that
// went stale between the two calls can never start a run in a directory that is not there.
import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { execFile } from "node:child_process";

// THE PANEL'S TWO READS ARE BOUGHT WHEN THE RESOLVER NEEDS THEM (queue row 1720). `worktreeList` and `ownTree` each
// reach a dozen panel modules (hosts, log, scan, the remote readers), and the lander (tools/land-pr.mjs) asks this
// module the branch-owner question below while running as a standalone tool that a fixture carries as a handful of
// files. A static import would make the whole panel a requirement of every landing, so the two reads are imported on
// first use: the pure questions in this file cost node and nothing else, and a caller that never resolves a name
// pays nothing for them.
let panelModules = null;
async function panelReads() {
  if (!panelModules) {
    const [project, own] = await Promise.all([import("./project.js"), import("./own-tree.js")]);
    panelModules = { worktreeList: project.worktreeList, ownTree: own.ownTree };
  }
  return panelModules;
}

const TAG_RE = /-([0-9a-f]{6})$/i;
const normKey = (s) => String(s ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const clean = (s) => String(s ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const lastSegment = (s) => normKey(s).split("/").filter(Boolean).pop() || "";
// Absolute the way Windows and POSIX write one: a drive letter, a UNC prefix, or a leading slash. A relative
// name is never this, which is the whole point — it is a name that has to be resolved somewhere.
const isAbsoluteish = (s) => /^[a-zA-Z]:[\\/]/.test(String(s)) || String(s).startsWith("\\\\") || String(s).startsWith("/");
// Exported for the replay guard, which must ask the same question of a debt's recorded target: a full path is judged
// as it stands, and only a name that has to be resolved somewhere goes through `resolveExistingTarget`.
export { isAbsoluteish };

// The fix a refused resolution offers, in the resolver's own terms: one of the three spellings, or a new tree. It
// lives beside the resolution so the pre-flight route, the line's dry run and anything else that reports a refusal
// print one sentence rather than three paraphrases of it.
export const TREE_RESOLVE_REMEDY =
  "name a path that exists, a worktree directory name, or a branch of that project, or write SPAWN without IN to cut a new tree";

// The parts every tree name is made of: `<slug>-<tag>` on the directory and on `wtgui/<slug>-<tag>` on the
// branch. The slug is cut from whatever named the tree first; the tag is six hex. Six hex can also BE the whole
// name, and then it is the tag being named — the one part a rename keeps.
export function nameParts(raw) {
  const full = normKey(raw).replace(/^refs\/heads\//, "");
  const base = lastSegment(full);
  if (!base) return null;
  if (full === base && /^[0-9a-f]{6}$/i.test(base)) return { full, base, tag: base.toLowerCase(), slug: null, tagOnly: true };
  const found = (TAG_RE.exec(base) || [])[1];
  const tag = found ? found.toLowerCase() : null;
  return { full, base, tag, slug: tag ? base.slice(0, -(tag.length + 1)) || null : base, tagOnly: false };
}

// Which predicate found it, worded as the card says it back. Ordered by how much each one actually ties the
// want to this tree: the name still being there, then the branch, then the tag a rename keeps, then a slug cut
// from the same prompt. Returns null when nothing ties them.
export function matchHow(want, tree) {
  if (!want || !tree?.path) return null;
  const dir = nameParts(tree.path);
  const br = tree.branch ? nameParts(tree.branch) : null;
  if (want.tagOnly) {
    if (dir?.tag === want.tag) return `the tag ${want.tag} on ${dir.base}`;
    if (br?.tag === want.tag) return `the tag ${want.tag} on branch ${br.full}`;
    return null;
  }
  // A want written as a branch (`wtgui/<slug>-<tag>`) says its own kind: the branch rule answers before the
  // directory-name rule, because that is what was actually named. A bare name is a directory name first.
  const branchish = want.full !== want.base;
  if (branchish && br && (want.full === br.full || want.base === br.base)) return `the branch ${br.full}`;
  if (dir && want.base === dir.base) return `the directory name ${dir.base}`;
  if (br && (want.full === br.full || want.base === br.base)) return `the branch ${br.full}`;
  if (want.tag && (dir?.tag === want.tag || br?.tag === want.tag)) return `the six-hex tag ${want.tag} (a rename keeps it)`;
  if (want.slug && (want.slug === dir?.slug || want.slug === br?.slug)) return `the slug ${want.slug}`;
  return null;
}

const isDir = (p) => stat(p).then((s) => s.isDirectory()).catch(() => false);

// ---------- the tree that owns a branch (queue row 1720) ----------

// A `git worktree list --porcelain` answer as the rows a tree choice is made over: one row per checkout, the branch
// that checkout has, and the three states that decide whether it may be written in - `locked` (somebody said hands
// off), `bare` (no checkout at all) and a detached HEAD (which holds no branch to name). `lib/project.js`'s
// worktreeList is the same parse for an async caller holding a project record; this one takes the TEXT, so the
// lander can ask it with the read it already makes to find the primary checkout, and a test can supply the text.
export function worktreeRows(text) {
  const rows = [];
  let cur = null;
  for (const raw of String(text ?? "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("worktree ")) {
      cur = { path: line.slice("worktree ".length).trim(), branch: null, detached: false, locked: false, bare: false };
      if (cur.path) rows.push(cur);
      continue;
    }
    if (!cur) continue;
    if (line.startsWith("branch ")) cur.branch = line.slice("branch ".length).trim().replace(/^refs\/heads\//, "");
    else if (line === "detached") cur.detached = true;
    else if (line === "bare") cur.bare = true;
    else if (line === "locked" || line.startsWith("locked ")) cur.locked = true;
  }
  return rows;
}

// WHICH TREE OWNS A BRANCH: the one checkout whose HEAD is that branch, or null when none has it. The branch name is
// matched EXACTLY - a git ref is case-sensitive, and this board's own tree names carry both cases in one slug - and
// `exclude` is the tree asking, because "the tree that holds it" has to be a tree the caller can write in, never the
// one it is already in.
export function treeOnBranch({ rows = [], branch = null, exclude = null } = {}) {
  const want = String(branch ?? "").trim().replace(/^refs\/heads\//, "");
  if (!want) return null;
  const skip = exclude ? normKey(exclude) : null;
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row?.path || !row.branch) continue;
    if (String(row.branch) !== want) continue;
    if (skip && normKey(row.path) === skip) continue;
    return { path: clean(row.path), branch: row.branch, locked: Boolean(row.locked) };
  }
  return null;
}

// Where a written-down name can mean something, in order: the path as written (absolute, or relative to the
// process's cwd — exactly what the spawn asked before), then inside the project's own checkout, then that
// project's `.worktrees/` directory, which is where a tree cut from a prompt lands and where a branch whose
// base is the directory name (`wtgui/<slug>-<tag>`) is found without asking git anything.
function literalCandidates(asked, project) {
  if (isAbsoluteish(asked)) return [{ at: asked, how: "the path as written", resolved: false }];
  const out = [{ at: path.resolve(asked), how: "the path as written", resolved: false }];
  if (project?.path) {
    const base = lastSegment(asked);
    out.push({ at: path.join(project.path, asked), how: `a directory inside ${project.name}`, resolved: true });
    if (base) out.push({ at: path.join(project.path, ".worktrees", base), how: `the worktree directory ${base} of ${project.name}`, resolved: true });
  }
  return out;
}

// Which projects' worktree lists are worth asking. A path inside a project is that project's business; an
// absolute path that belongs to no project cannot be placed in any repository — a worktree list is per
// repository — so it refuses instead of matching a directory name in someone else's repo. A bare name or a
// branch could belong to any of them, and there is no repository to ask first.
function projectsToSearch({ asked, project, projects }) {
  if (project?.path) return [project];
  const key = normKey(asked);
  const inside = projects
    .filter((p) => p?.path && (key === normKey(p.path) || key.startsWith(`${normKey(p.path)}/`)))
    .sort((a, b) => normKey(b.path).length - normKey(a.path).length);
  if (inside.length) return [inside[0]];
  if (isAbsoluteish(asked)) return [];
  return projects.filter((p) => p?.path);
}

const describeTree = (t) => `${t.path}${t.branch ? ` (${t.branch})` : ""}`;

// What the card says, in one place: the tree that was picked and the one thing that tied the want to it. Empty
// when nothing had to be resolved, because a path that was where the line said it was is not news.
export function resolutionNote(res) {
  if (!res?.ok || !res.resolved) return "";
  return `${res.asked} → ${res.path} (matched ${res.how})`;
}

// The tree a written-down name means, in the three spellings a spawn accepts: the path as written, a worktree
// directory name, a branch.
//
// The answer for a path that is still where the line said it was also carries `own` — the `ownTree` answer that
// proved the directory is a tree of its own (queue row 1671). It is handed on, not re-asked: the spawn route needs
// the same child's other two facts (does the repository have a commit, and what is its top level) to decide its
// refusals and its owner path, and asking git again in two more processes is the same question paid for twice. The
// worktree-list branch answers `own: null`: no tree was judged there, so a caller must read those facts itself.
export async function resolveExistingTarget({ target, project = null, projects = [], thread = null, listTrees = null } = {}) {
  const asked = String(target ?? "").trim().replace(/^["']|["']$/g, "");
  const asPath = () => `${path.resolve(asked)} does not exist or is not a directory`;
  const asName = () => `${asked} is not a directory, a worktree directory name, or a branch of any known project`;
  if (!asked) return { ok: false, reason: "empty", error: "a SPAWN IN line needs a directory, a worktree name or a branch", candidates: [] };
  const want = nameParts(asked);
  // The panel's own two reads, bought on first use (see `panelReads` above): a caller that hands over `listTrees` still
  // needs `ownTree`, so the pair is taken once and kept.
  const reads = await panelReads();
  const list = listTrees || ((p) => reads.worktreeList(p.path));

  // 1. A directory that is still where the line said it was is never second-guessed - unless it is only the
  //    SHELL of a tree. A worktree removed while its empty directory stayed behind passes isDir, and git there
  //    walks up and answers for the project's own checkout, so a run started in it works in the PRIMARY tree
  //    (./own-tree.js). Such a directory is remembered and refused below when nothing else resolves.
  const leftovers = [];
  for (const cand of literalCandidates(asked, project)) {
    if (!(await isDir(cand.at))) continue;
    const own = await reads.ownTree(cand.at);
    if (!own.ok && own.outer) {
      leftovers.push({ at: clean(cand.at), outer: own.outer });
      continue;
    }
    return { ok: true, path: clean(cand.at), branch: null, project: project?.name || null, asked, from: asked, resolved: cand.resolved, how: cand.how, candidates: [], own };
  }

  // 2. Otherwise ask git which trees the project(s) actually have. The one thread that is not a path — a thread
  //    whose slug named this tree — is matched the same way a written-down slug is, because it is the same slug.
  const wants = [want, thread ? nameParts(String(thread).replace(/^wtgui-/, "")) : null].filter(Boolean);
  const search = projectsToSearch({ asked, project, projects });
  const matches = [];
  for (const proj of search) {
    const trees = await Promise.resolve(list(proj)).catch(() => []);
    for (const t of Array.isArray(trees) ? trees : []) {
      if (!t?.path) continue;
      const who = wants.map((w) => matchHow(w, t)).find(Boolean);
      if (!who) continue;
      if (matches.some((m) => normKey(m.path) === normKey(t.path))) continue;
      matches.push({ path: clean(t.path), branch: t.branch || null, project: proj.name || null, how: who });
    }
  }

  const pathLike = isAbsoluteish(asked) || asked.includes("/") || asked.includes("\\");
  if (!matches.length) {
    if (leftovers.length) {
      const first = leftovers[0];
      return {
        ok: false,
        reason: "leftover",
        error: `${first.at} is not a tree any more - its worktree was removed and git answers for ${first.outer} there, so a run started in it would work in the project's own checkout`,
        candidates: [],
      };
    }
    return { ok: false, reason: "missing", error: pathLike ? asPath() : asName(), candidates: [] };
  }

  // The list is a read, not a promise: a tree moved or removed a second ago must land in the same refusal.
  const live = [];
  for (const m of matches) if (await isDir(m.path)) live.push(m);
  if (!live.length) return { ok: false, reason: "missing", error: pathLike ? asPath() : asName(), candidates: [] };
  if (live.length > 1) {
    const where = search.length === 1 ? `the worktrees of ${search[0].name}` : "the known projects";
    return {
      ok: false,
      reason: "ambiguous",
      error: `${asked} matches ${live.length} worktrees in ${where} — name one of them: ${live.map(describeTree).join(" · ")}`,
      candidates: live,
    };
  }
  const [only] = live;
  return { ok: true, path: only.path, branch: only.branch, project: only.project, asked, from: asked, resolved: true, how: only.how, candidates: [] };
}

// ---------- the head tree: who holds a branch, and whether it is busy AT THE CUT (queue row 1738) ----------
//
// The lander asks this question when it already has a pull request to land: `treeOnBranch` names the checkout whose
// HEAD is the PR's head branch, and the landing either writes that tree or falls back to the by-ref route. Finding
// that out fifteen minutes into a landing is the cost queue row 1738 exists for, so the cut asks it first.
//
// A RECORDED BUSY STATE IS A HINT, NEVER A FACT. The board keeps a per-tree record - `live`, `liveWhy`,
// `lastAliveAt`, `scannedAt` - and a row that has not been re-read for a quarter of an hour still says exactly what it
// said then. A cut that refuses on that record turns a tree that has been idle for fifteen minutes into a line the
// reader is told to wait on for something that already ended. So the judgement below refuses only on what is true at
// the moment it is asked: the LIVE JOBS the job store holds in that tree, and the tree's OWN LOCK (git's
// `worktrees/<name>/locked` file, which is what `git worktree lock` writes and what a worktree list reports). The
// record is what buys the re-check; when the re-check cannot be made at all - an unreadable job store - the recorded
// refusal stands, and its AGE goes into the sentence, because "busy" is not a sentence a reader can act on and "the
// record of a run in that tree is 15 min old" is.
//
// The cost of the re-check, so a caller can cap it: ONE fs read of the tree's gitdir lock, and ONE pass over the job
// store the panel already holds in memory. No git child, no remote call, no runs-API round trip.
export const CHECK_HEAD = "head";

// The words the answer carries, so a caller (and a test) reads a code instead of parsing a sentence.
export const HEAD_TREE_CODES = {
  busy: "head_tree_busy",
  locked: "head_tree_locked",
  unreadable: "head_tree_unreadable",
  free: "head_tree_free",
  // NOT A JUDGEMENT, the resolution's own answer (queue row 1806): the cut could not read a branch for the tree it
  // was about to judge, so the busy-head question had nothing to ask. It is a NOTE (`allowed: true`) and it is said
  // in the sentence, because a check that quietly checked nothing reads exactly like a check that found nothing.
  noBranch: "head_tree_no_branch",
};

// WHERE THE JUDGEMENT'S BRANCH CAME FROM (queue row 1806): "caller" is a `branch=` the query named; "list" is the
// panel's own read of the tree's checkout; "tree" is ONE `git rev-parse --abbrev-ref HEAD` run inside the tree,
// asked only when the list could not answer. A caller that reads `branchSource` knows whether the cut was told the
// head branch or worked it out, and a refusal says it in words rather than leaning on a guess silently.
export const HEAD_BRANCH_SOURCES = Object.freeze({
  caller: "the caller",
  list: "the worktree list",
  tree: "the tree's own HEAD",
});

// A branch NAME, or null. git answers "HEAD" for a detached checkout, and a branch called HEAD is not a branch: the
// reader that carries `branch` from anywhere - the caller, the worktree list, git - is normalised here, so a detached
// tree cannot be judged against a branch by that name.
export function branchName(raw) {
  const said = String(raw ?? "").trim().replace(/^refs\/heads\//, "");
  return !said || said === "HEAD" ? null : said;
}

// How old a stamp is, in whole minutes, or null when it carries no readable time.
export function ageMinutes(at = null, now = Date.now()) {
  const then = Date.parse(String(at ?? ""));
  if (!Number.isFinite(then)) return null;
  return Math.max(0, Math.round((Number(now) - then) / 60_000));
}

// The age as a sentence fragment: the part a refusal cannot leave out.
export function agePhrase(minutes = null) {
  if (minutes === null || minutes === undefined || !Number.isFinite(Number(minutes))) return "with no time on it";
  const n = Math.max(0, Math.round(Number(minutes)));
  if (n === 0) return "less than a minute old";
  if (n === 1) return "1 min old";
  return `${n} min old`;
}

// One tree row out of a list of them (the project's worktree list, or the board's scanned rows - both carry `path`).
export function treeRowFor(rows = [], treePath = null) {
  const want = normKey(treePath);
  if (!want) return null;
  return (Array.isArray(rows) ? rows : []).find((r) => r && normKey(r.path) === want) || null;
}

// THE RECORDED BUSY STATE, reduced to what a judgement needs: says a run is in this tree, and when that was seen.
// `null` when the record says nothing is running there, because silence is not a busy state to re-check.
export function recordedBusyOf(row = null) {
  if (!row || row.live !== true) return null;
  return {
    at: String(row.lastAliveAt || row.scannedAt || row.cachedAt || "").trim() || null,
    scannedAt: String(row.scannedAt || "").trim() || null,
    why: String(row.liveWhy || "").trim() || null,
  };
}

// THE TREE'S OWN LOCK, read from the tree: a linked worktree's `.git` is a FILE pointing at its gitdir, and git's
// `worktree lock` writes `locked` there. A primary checkout has a `.git` directory and cannot carry one, which is the
// free answer. Unreadable is `null` (the caller says "could not tell"), never a refusal invented from a failed read.
export async function treeLockOf(treePath = null) {
  const at = clean(treePath);
  if (!at) return null;
  const dotGit = path.join(at, ".git");
  let dir = dotGit;
  try {
    const st = await stat(dotGit);
    if (st.isFile()) {
      const text = await readFile(dotGit, "utf8");
      const found = /^\s*gitdir:\s*(.+)$/m.exec(text);
      if (!found) return null;
      dir = found[1].trim();
      if (!path.isAbsolute(dir)) dir = path.resolve(at, dir);
    }
  } catch {
    return null;
  }
  const lockFile = path.join(dir, "locked");
  try {
    const text = String(await readFile(lockFile, "utf8")).trim();
    return { locked: true, why: text || "locked with git worktree lock", at: lockFile };
  } catch {
    return { locked: false, why: null, at: lockFile };
  }
}

// THE TREE'S OWN HEAD BRANCH, from git rather than from a list somebody wrote (queue row 1806). The busy-head
// check needs the branch the cut is about, and until this read it had only what the CALLER passed: with no
// `branch=` the route fell back to the named tree's row in the worktree list, which is a second-hand reading and is
// absent whenever the list could not be read or the tree is spelled differently there. One `rev-parse` inside the
// tree answers the question git owns, and it is asked only when nothing cheaper answered (the caller's `branch=`,
// then the list's row) - so the common hand-written line pays nothing for it.
//
// A DETACHED HEAD ANSWERS "HEAD", which is no branch at all: `branch` is null and `why` says so, because a carried
// null is the hole this row is about. A directory git cannot answer for is `ok: false` with git's own line, never
// an invented branch.
export const HEAD_BRANCH_TIMEOUT_MS = 5_000;
export async function treeHeadBranch(treePath = null, { timeout = HEAD_BRANCH_TIMEOUT_MS } = {}) {
  const at = clean(treePath);
  if (!at) return { ok: false, branch: null, why: "no tree was named" };
  const out = await new Promise((resolve) => {
    execFile(
      "git",
      ["-C", at, "rev-parse", "--abbrev-ref", "HEAD"],
      {
        encoding: "utf8",
        timeout,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "echo" },
      },
      (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ""), stderr: String(stderr || "") }),
    );
  });
  if (out.err) {
    const said = String(out.stderr || out.err?.message || out.err || "").replace(/\s+/g, " ").trim();
    return { ok: false, branch: null, why: said || "git could not answer for that tree" };
  }
  const said = String(out.stdout || "").trim();
  if (!said) return { ok: false, branch: null, why: "git answered nothing for that tree's HEAD" };
  if (said === "HEAD") return { ok: true, branch: null, why: "its HEAD is detached, so it is on no branch" };
  return { ok: true, branch: said.replace(/^refs\/heads\//, ""), why: null };
}

// The project's worktree list as rows, through the same panel read the resolver uses. `null` when it cannot be read,
// so a caller can tell "no other tree holds it" from "nobody could tell" - the two answers a refusal must not merge.
export async function worktreeRowsOf(project = null) {
  if (!project?.path) return null;
  try {
    const reads = await panelReads();
    const rows = await reads.worktreeList(project.path);
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

/**
 * IS THE TREE THAT HOLDS THE HEAD BRANCH BUSY, AT THE MOMENT OF THE CUT?
 *
 * `live` is the job store's answer for that tree (its summaries, filtered or not: a row with no live status is
 * dropped here), `lock` is `treeLockOf`'s answer, `recorded` is `recordedBusyOf`'s reading of the board's row, and
 * `liveRead` says whether the store could be read at all ("ok" | "unreadable").
 *
 * Returns null when the tree is free and nothing was recorded about it, a NOTE (`allowed: true`, `head_tree_free`)
 * when a recorded busy state was re-checked and found stale, and a REFUSAL otherwise. A refusal always says which
 * source judged it (`judgedBy`) and, whenever a record is part of the evidence, how old that record is.
 * @returns {{check:string, code:string, reason:string, remedy:string, allowed?:boolean, judgedBy:string}|null}
 */
export function headTreeBusy({ branch = null, tree = null, live = [], lock = null, recorded = null, liveRead = "ok", now = Date.now() } = {}) {
  if (!tree?.path) return null;
  const where = clean(tree.path);
  const holds = `the tree that holds ${branch ? `the head branch ${branch}` : "the head branch"}, ${where},`;
  const holders = (Array.isArray(live) ? live : []).filter((j) => j && (j.id || j.runId));
  // 1. THE JOB STORE, WHICH IS THE ONE LIVE FACT THE CUT CAN ALWAYS READ. A run standing in it now is a fact about
  //    this second, whatever any record says.
  if (holders.length) {
    const one = holders[0];
    const thread = String(one.thread || "").trim();
    const status = String(one.status || "").trim();
    const job = String(one.id || one.runId || "").trim();
    const said = `${job ? `job ${job}` : "a run"}${thread ? ` on thread ${thread}` : ""}${status ? `, ${status}` : ""}`;
    return {
      check: CHECK_HEAD,
      code: HEAD_TREE_CODES.busy,
      judgedBy: "the job store",
      reason: `${holds} has a live run in it (${said}) - a landing started anywhere else would have to re-align that branch from under a working tree`,
      remedy: `wait for ${job ? `job ${job}` : "that run"}${thread ? ` on thread ${thread}` : ""} to end, or start the cut in that tree instead (SPAWN IN ${clean(tree.path)}), which lands the branch where it already is`,
    };
  }
  // 2. THE TREE'S OWN LOCK. Nobody may write the tree while it is locked, so a landing there cannot re-align in
  //    place, and the lock is a file read rather than a record.
  if (lock?.locked) {
    return {
      check: CHECK_HEAD,
      code: HEAD_TREE_CODES.locked,
      judgedBy: "the tree's own lock",
      reason: `${holds} is locked (${String(lock.why || "git worktree lock").trim()}) - nothing may be written there, so a landing cannot re-align the branch in place`,
      remedy: `unlock it (git worktree unlock ${clean(tree.path)}) once whoever locked it is done, or wait and start the cut in that tree`,
    };
  }
  // 3. THE RE-CHECK COULD NOT BE MADE. The record is all there is, so it still refuses, and the AGE is the sentence:
  //    a reader can act on "15 min old" and cannot act on "busy".
  if (liveRead !== "ok") {
    if (!recorded) return null;
    return {
      check: CHECK_HEAD,
      code: HEAD_TREE_CODES.unreadable,
      judgedBy: "the board's record, which the job store could not confirm",
      reason: `the job store could not be read at the cut, and the board's record of a run in ${holds} is ${agePhrase(ageMinutes(recorded.at, now))}${recorded.why ? ` (${recorded.why})` : ""}, so the tree is refused on a record nobody could re-check`,
      remedy: "re-run the pre-flight when the job store answers: the record buys a re-check at the cut, and an unreadable re-check is not evidence that the tree is free",
    };
  }
  // 4. THE RECORD WAS RE-CHECKED AND IS STALE. The line is taken, and the answer says so in the reader's own terms:
  //    the age of what refused it a quarter of an hour ago, and what replaced it.
  if (recorded) {
    return {
      check: CHECK_HEAD,
      code: HEAD_TREE_CODES.free,
      allowed: true,
      judgedBy: "the job store, against the board's record",
      reason: `the board's record of a run in ${holds} is ${agePhrase(ageMinutes(recorded.at, now))} and the job store no longer holds it, so the tree is free and the cut takes the line`,
      remedy: "write the cut as it is: a recorded busy state buys a re-check at the cut, it never ends a line",
    };
  }
  return null;
}

