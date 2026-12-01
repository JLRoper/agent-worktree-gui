// THE CUT RECEIPT: one transaction, and the row says what came of it.
//
// Two half cuts were measured on 2026-12-01, both through the same seam. A SPAWN produced a worktree and a branch
// with no job behind it: lib/jobs.js `makeWorktree` ran, the gateway refused the run, and the failed summary left
// the tree standing. Another SPAWN produced nothing at all and no refusal: the spawner resolved with no run, the
// caller returned null, and the queue row still read `queued` as if the line had never been written. Both are the
// same missing fact - the row never learned what the cut actually did - and both are fixed by making the cut one
// transaction that writes its own receipt:
//
//   completed   { tree, branch, runId, thread, at }   all four exist: the worker is running in that tree
//   refused     { refused: true, reason, at }         no worker exists, and the row says why
//
// A completed cut's branch and tree are ROLLED BACK when the job cannot start (lib/assistant.js `cutForRow` calls
// `rollbackCut`), so a tree with no job cannot survive the cut that made it. The receipt is written in the same
// queue write that links the thread and the run (`linkTaskRun`), which is the one moment all four facts are known -
// a second write would be a window a crash could sit in, and that window is the defect this module exists for.
//
// Everything here is pure except `rollbackCut`, which runs git through an injected runner so a test proves the
// rollback on a real repository rather than a mock of one.
import { existsSync, rmdirSync } from "node:fs";

export const RECEIPT_VERSION = 1;
// A refusal sentence is a reason and a remedy; the cap keeps a pathological one from filling a queue file.
export const CUT_REASON_CAP = 400;
export const CUT_PATH_CAP = 260;
// The files a brief can name, bounded. A brief that lists more than this is not describing one cut.
export const CUT_FILES_CAP = 40;

const iso = (at) => {
  const value = at instanceof Date ? at : new Date(at ?? Date.now());
  return Number.isFinite(value.getTime()) ? value.toISOString() : new Date().toISOString();
};
const oneLine = (text, cap) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, cap);
const cleanPath = (p) =>
  String(p ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .trim();
const normKey = (p) => cleanPath(p).toLowerCase();

/**
 * The receipt for a cut that COMPLETED: the tree, the branch, the run, the thread, and when. All four facts are
 * required - an object missing one is not a receipt and reads as absent, because a row that names three of the four
 * is the half cut this record exists to make impossible.
 * @returns {{tree:string, branch:string, runId:string, thread:string, at:string}|null}
 */
export function cutReceiptFor(job = null, { at = new Date() } = {}) {
  if (!job || typeof job !== "object") return null;
  const tree = cleanPath(job.worktreePath || job.ownerPath || job.cwd || "");
  const branch = String(job.branch ?? "").trim();
  const thread = String(job.thread ?? "").trim();
  // The RUN, not only the thread: the panel's job id is the record, and the gateway's run id is what the runs API
  // answers for. A job that never reached the gateway carries neither, and is a refusal instead.
  const runId = String(job.runId || (job.status && job.status !== "failed" ? job.id : "") || "").trim();
  if (!tree || tree.length > CUT_PATH_CAP) return null;
  if (!branch || !thread || !runId) return null;
  return { tree, branch, runId, thread, at: iso(at) };
}

/**
 * The receipt for a cut that was REFUSED, or that produced no worker at all. `reason` is the whole sentence the row
 * and the card read (the obstacle and the remedy), not a code: the row is read by a person and by the assistant on
 * its next wake, and a code with no sentence is the silence this record replaces.
 * @returns {{refused:true, reason:string, code:string|null, at:string}}
 */
export function refusedCut({ reason = "", code = null, at = new Date() } = {}) {
  return {
    refused: true,
    reason: oneLine(reason, CUT_REASON_CAP) || "the cut did not finish and the panel recorded no reason",
    ...(String(code ?? "").trim() ? { code: String(code).trim() } : {}),
    at: iso(at),
  };
}

/**
 * One receipt, normalised. The queue schema carries it through `pickTask`, so a receipt written once reads back on
 * every later read and a later write cannot erase it: a completed receipt without all four facts, or a refusal
 * without a reason, is not a receipt and normalises to null rather than to a partial record.
 */
export function normCutReceipt(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (value.refused === true) {
    const reason = oneLine(value.reason, CUT_REASON_CAP);
    if (!reason) return null;
    return { refused: true, reason, ...(String(value.code ?? "").trim() ? { code: String(value.code).trim() } : {}), at: iso(value.at) };
  }
  const tree = cleanPath(value.tree);
  const branch = String(value.branch ?? "").trim();
  const runId = String(value.runId ?? "").trim();
  const thread = String(value.thread ?? "").trim();
  if (!tree || !branch || !runId || !thread) return null;
  return { tree, branch, runId, thread, at: iso(value.at) };
}

// ---- the files a cut will touch ---------------------------------------------------------------------------------
//
// A fresh tree has no files yet, so the honest question at the cut is what the brief ASKS FOR: the repo paths it
// names, plus the files the row itself claims. That is the set the lane is measured on. It is deliberately a
// path-shape match and not a reading of the code - a brief that says "the report screen" names nothing, and a cut
// with no computed files opens no lane rather than guessing one.
const FILE_EXTENSIONS = "js|mjs|cjs|jsx|ts|tsx|json|html|css|scss|md|sh|ps1|py|java|kt|xml|yml|yaml|sql|vue|toml|cfg|ini";
// A path with a known extension, at a word boundary, not inside a longer path or a URL. The look-behind is spelled
// as a consumed prefix because the oldest Node the panel supports has no look-behind everywhere it runs.
const FILE_RE = new RegExp(`(?:^|[\\s("'\`\\[])((?:[A-Za-z0-9_.@+-]+/)*[A-Za-z0-9_.@+-]+\\.(?:${FILE_EXTENSIONS}))(?=$|[\\s)"'\`\\],.:;])`, "g");

/**
 * The files a cut will touch: the row's own claim first, then every repo path the brief names, in the order they
 * appear and without duplicates. Bounded by `cap`; a token that is not a plausible repo path is ignored.
 * @returns {string[]}
 */
export function cutFiles({ prompt = "", task = null, cap = CUT_FILES_CAP } = {}) {
  const out = [];
  const add = (raw) => {
    const file = String(raw ?? "")
      .replace(/\\/g, "/")
      .replace(/^\.\//, "")
      .replace(/^\/+/, "")
      .trim();
    if (!file || file.length > CUT_PATH_CAP) return;
    if (/^[A-Za-z]:/.test(file)) return;
    if (!out.includes(file)) out.push(file);
  };
  for (const file of Array.isArray(task?.files) ? task.files : []) add(file);
  const text = String(prompt ?? "").replace(/\\/g, "/");
  for (const match of text.matchAll(FILE_RE)) add(match[1]);
  return out.slice(0, cap);
}

// ---- the rollback -----------------------------------------------------------------------------------------------
//
// The safety rule first: only a tree this panel cuts is ever removed, which means a directory under `<repo>/.worktrees/`
// and never the repository's own checkout. A caller that hands the checkout gets a refusal, not a delete.
const underWorktrees = (repo, tree) => {
  const root = normKey(repo);
  const at = normKey(tree);
  return Boolean(root) && Boolean(at) && at !== root && at.startsWith(`${root}/.worktrees/`);
};

/**
 * Undo a cut whose job could not start: `git worktree remove --force`, then `git branch -D`, then git's own listing
 * and branch list are re-read to prove both are gone. `git` is the panel's runner (`lib/scan.js` `gitIn`), injected so
 * this module holds no process of its own.
 *
 * The branch is deleted only after the worktree is gone, and only when it names something: a tree removal that fails
 * leaves the branch alone, because a branch whose tree still exists is not a half cut - it is the cut, minus a run.
 * @returns {{ok:boolean, steps:Array, treeGone:boolean, branchGone:boolean, refused?:string}}
 */
export async function rollbackCut({ repo = "", tree = "", branch = "", git = null } = {}) {
  const steps = [];
  const run = typeof git === "function" ? git : null;
  if (!run) return { ok: false, steps, treeGone: false, branchGone: false, refused: "no git runner was handed to the rollback" };
  if (!normKey(repo) || !normKey(tree)) return { ok: false, steps, treeGone: false, branchGone: false, refused: "the rollback needs the repository and the tree" };
  if (!underWorktrees(repo, tree)) {
    return { ok: false, steps, treeGone: false, branchGone: false, refused: `refused to remove ${cleanPath(tree)}: it is not a .worktrees/ tree of ${cleanPath(repo)}` };
  }
  const removed = await run(repo, ["worktree", "remove", "--force", cleanPath(tree)], 30000);
  steps.push({ step: "worktree", ok: Boolean(removed?.ok), detail: oneLine(removed?.err || removed?.out || "", 200) });
  // A tree git removed can still leave an empty shell behind when a handle held its last directory. A PLAIN rmdir is
  // the only removal this module performs: it fails on anything that is not an empty directory.
  if (removed?.ok && existsSync(cleanPath(tree))) {
    try {
      rmdirSync(cleanPath(tree));
    } catch {
      /* not empty, so nothing of ours is left in it */
    }
  }
  let branchGone = !String(branch ?? "").trim();
  if (removed?.ok && String(branch ?? "").trim()) {
    const del = await run(repo, ["branch", "-D", String(branch).trim()], 15000);
    steps.push({ step: "branch", ok: Boolean(del?.ok), detail: oneLine(del?.err || del?.out || "", 200) });
  }
  // Verified, not assumed: git's own two lists are the evidence the row and the report quote.
  const listed = await run(repo, ["worktree", "list", "--porcelain"], 15000);
  const treeGone = listed?.ok ? !String(listed.out || "").split(/\r?\n/).some((line) => line.startsWith("worktree ") && normKey(line.slice("worktree ".length).trim()) === normKey(tree)) : !existsSync(cleanPath(tree));
  if (String(branch ?? "").trim()) {
    const kept = await run(repo, ["branch", "--list", String(branch).trim()], 15000);
    branchGone = kept?.ok ? String(kept.out || "").trim() === "" : false;
  }
  return { ok: treeGone && branchGone, steps, treeGone, branchGone };
}
