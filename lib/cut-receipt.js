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

// ---- the files a cut will touch, and the ones its brief FORBIDS ------------------------------------------------
//
// A fresh tree has no files yet, so the honest question at the cut is what the brief ASKS FOR: the repo paths it
// names, plus the files the row itself claims. That is the set the lane is measured on. It is deliberately a
// path-shape match and not a reading of the code - a brief that says "the report screen" names nothing, and a cut
// with no computed files opens no lane rather than guessing one.
//
// A PATH NAMED IN A PROHIBITION IS NOT A FILE THE BRIEF ASKS FOR (queue row 1092, measured 2026-12-14). The match
// cannot read intent, so a brief that warned the next worker away from a file - "do NOT touch lib/assistant.js,
// because row 1090 holds that file in another tree right now" - reserved that file and refused the cut on its own
// warning. `prohibitionAt` reads the narrow shapes a prohibition takes and skips the paths they govern:
//
//   do not touch X / never open X / must not change X     the instruction before the path is negated
//   X is outside this row / X is not yours                the path is the subject and its own clause negates it
//   `the cut #1091 would touch X, and ... already holds it`   a QUOTED refusal, in the panel's own words
//
// Anything else that names a path still counts as a touch, and the row's own claim is never filtered: a row that
// lists the file in its `files` field keeps it reserved however its brief talks about it. The reading is one-way on
// purpose - a prohibition can only ever DROP a path the prose named, never add one, and never lift the live-tree
// refusal for a file the row claims.
const FILE_EXTENSIONS = "js|mjs|cjs|jsx|ts|tsx|json|html|css|scss|md|sh|ps1|py|java|kt|xml|yml|yaml|sql|vue|toml|cfg|ini";
// A path with a known extension, at a word boundary, not inside a longer path or a URL. The look-behind is spelled
// as a consumed prefix because the oldest Node the panel supports has no look-behind everywhere it runs.
const FILE_RE = new RegExp(`(?:^|[\\s("'\`\\[])((?:[A-Za-z0-9_.@+-]+/)*[A-Za-z0-9_.@+-]+\\.(?:${FILE_EXTENSIONS}))(?=$|[\\s)"'\`\\],.:;])`, "g");

// The verb a brief uses to say what to do to a path, and the negation that turns that instruction into a prohibition.
const INSTRUCTION_VERB = "touch|open|edit|change|modify|read|write|create|delete|remove|move|update|add|include|name|use|claim|reserve|land|rewrite|replace|patch|visit";
const NEGATION = "(?:(?:do|does|did|must|should|shall|will|would|can|could|may)\\s+)?(?:not|never)\\b";
// The clause a path sits in: a sentence, a line, or a semicolon ends it. A comma does not, because a brief lists
// paths with commas; the LAST instruction verb before the path is what decides, so a second clause joined by "but"
// or "and" is read on its own verb.
const CLAUSE_BREAK = /[.!?;\n]/;
const VERB_RE = new RegExp(`\\b(?:${INSTRUCTION_VERB})(?:ed|ing|s)?\\b`, "gi");
// A negated instruction that ends at the path: "do not touch", "never open", "must not change". The gap refuses the
// double negatives that are really INSTRUCTIONS ("do not forget to update X"), so an idiom cannot lift the refusal.
const NEGATED_BEFORE = new RegExp(`${NEGATION}\\s+(?:(?!forget|forgetting|hesitate|fail)\\w+\\s+){0,2}(?:${INSTRUCTION_VERB})(?:ed|ing|s)?\\s*$`, "i");
// The listed prohibitions that name the path as their subject and negate it after: "X is outside this row",
// "X is not yours", "X is out of scope". The separators cover a quoted or backticked path.
const NEGATED_AFTER = new RegExp(
  `^[\\s,:'"\`]*(?:is|are|was|were|stays?|remains?|sits?)?\\s*(?:not\\s+(?:yours|mine|ours|in\\s+this\\s+row|this\\s+row'?s|part\\s+of\\s+this\\s+row|our\\s+job)|outside\\s+(?:this|the)\\s+row|out\\s+of\\s+(?:this\\s+row|scope)|off[- ]limits)\\b`,
  "i",
);
// The same prohibitions when the brief puts them BEFORE the path: "outside this row: X", "not yours: X".
const NEGATED_LEAD = new RegExp(
  `(?:not\\s+(?:yours|mine|ours|in\\s+this\\s+row|this\\s+row'?s|part\\s+of\\s+this\\s+row|our\\s+job)|outside\\s+(?:this|the)\\s+row|out\\s+of\\s+(?:this\\s+row|scope)|off[- ]limits)[\\s,:'"\`]*$`,
  "i",
);
// A quoted refusal is a prohibition too: it is the panel saying a tree already holds the file, which is the whole
// reason a brief repeats it. Only the panel's own vocabulary counts, so a quoted log line about anything else is
// still a plain mention.
const QUOTED_REFUSAL = /\b(?:would\s+touch|already\s+holds|holds\s+it|in\s+use\s+by|two\s+workers|put\s+two\s+workers)\b/i;
const QUOTE_PAIRS = [
  ["`", "`"],
  ['"', '"'],
  ["'", "'"],
];
// A prohibition whose object is a PRONOUN still forbids the file: "row 1090 holds lib/a.js in another tree; do NOT
// touch it, because ...". The referent is the nearest path before the sentence, which is how a brief writes it.
const PRONOUN_PROHIBITION = new RegExp(
  `(?:\\b(?:do|does|did|must|should|shall|will|would|can|could|may)\\s+)?\\b(?:not|never)\\b\\s+(?:(?!forget|forgetting|hesitate|fail)\\w+\\s+){0,2}(?:${INSTRUCTION_VERB})(?:ed|ing|s)?\\s+(?:it|that\\s+(?:file|path|module)|this\\s+(?:file|path|module))\\b`,
  "gi",
);
// How far back a pronoun looks for the path it means. A paragraph, bounded, so a stray "it" cannot reach the top.
const PRONOUN_LOOKBACK = 300;

// The span of a same-line quote pair that holds `index`, or null. Each delimiter is tried on its own so a backtick
// inside a double-quoted sentence does not end the outer quote.
function quotedSpanAt(text, index) {
  const lineStart = text.lastIndexOf("\n", index) + 1;
  const lineEndAt = text.indexOf("\n", index);
  const lineEnd = lineEndAt === -1 ? text.length : lineEndAt;
  for (const [open, close] of QUOTE_PAIRS) {
    let at = text.indexOf(open, lineStart);
    while (at !== -1 && at < lineEnd) {
      const end = text.indexOf(close, at + 1);
      if (end === -1 || end > lineEnd) break;
      if (at < index && index < end) return text.slice(at + 1, end);
      at = text.indexOf(open, end + 1);
    }
  }
  return null;
}

/**
 * Whether the path at `index` is named INSIDE A PROHIBITION rather than asked for. Pure, and narrow: the shapes are
 * the ones above, and anything not matched here is a touch.
 * @returns {boolean}
 */
export function prohibitionAt(text = "", index = 0, file = "") {
  const source = String(text ?? "");
  const at = Number(index) || 0;
  const name = String(file ?? "");
  if (!source || at < 0 || at > source.length) return false;
  // A QUOTED REFUSAL: the path sits in a quote whose words are the panel's own refusal.
  const quoted = quotedSpanAt(source, at);
  if (quoted && QUOTED_REFUSAL.test(quoted)) return true;
  // The clause the path sits in, and the part of it before and after the path.
  let start = at;
  while (start > 0 && !CLAUSE_BREAK.test(source[start - 1])) start -= 1;
  let end = at + name.length;
  while (end < source.length && !CLAUSE_BREAK.test(source[end])) end += 1;
  const before = source.slice(start, at);
  const after = source.slice(at + name.length, end);
  if (NEGATED_LEAD.test(before)) return true;
  if (NEGATED_AFTER.test(after)) return true;
  // The LAST instruction verb before the path decides: a negated verb prohibits the path that follows it, and a
  // plain verb after a negation ("do not touch X, then update Y") asks for it.
  let lastVerb = null;
  for (const match of before.matchAll(VERB_RE)) lastVerb = match;
  if (lastVerb) {
    const upTo = before.slice(0, (lastVerb.index ?? 0) + lastVerb[0].length);
    if (NEGATED_BEFORE.test(upTo)) return true;
  }
  return false;
}

// One comparable spelling for a claimed file: forward slashes, no leading ./ or /, and a drive letter is not a repo
// path. Returns "" for a token that is not one.
function normCutFile(raw) {
  const file = String(raw ?? "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .trim();
  if (!file || file.length > CUT_PATH_CAP) return "";
  if (/^[A-Za-z]:/.test(file)) return "";
  return file;
}

/**
 * The start offsets of paths that a PRONOUN prohibition refers to: "row 1090 holds lib/a.js in another tree, so do NOT
 * touch it". The referent is the LAST path matched before the sentence within `PRONOUN_LOOKBACK` characters. Offsets
 * rather than names, so a genuine mention of the same path elsewhere is still a touch.
 * @returns {Set<number>}
 */
function pronounProhibitions(text = "") {
  const source = String(text ?? "");
  const out = new Set();
  if (!source) return out;
  const paths = [];
  for (const match of source.matchAll(FILE_RE)) {
    const file = match[1];
    paths.push({ index: (match.index ?? 0) + match[0].lastIndexOf(file) });
  }
  for (const match of source.matchAll(PRONOUN_PROHIBITION)) {
    const at = match.index ?? 0;
    let referent = null;
    for (const path of paths) if (path.index < at && at - path.index <= PRONOUN_LOOKBACK) referent = path;
    if (referent) out.add(referent.index);
  }
  return out;
}

/**
 * The files a cut will touch, each with the SOURCE that named it: `"row"` for the row's own `files` field and
 * `"brief"` for a repo path the brief's prose asks for. A row file named in the prose too keeps both sources, and a
 * prohibition can only ever keep a prose path OUT. In the order they appear, without duplicates, bounded by `cap`.
 * @returns {Array<{file:string, sources:string[]}>}
 */
export function cutFileSources({ prompt = "", task = null, cap = CUT_FILES_CAP } = {}) {
  const out = [];
  const at = new Map();
  const add = (raw, source) => {
    const file = normCutFile(raw);
    if (!file) return;
    const seen = at.get(file);
    if (seen === undefined) {
      at.set(file, out.length);
      out.push({ file, sources: [source] });
      return;
    }
    if (!out[seen].sources.includes(source)) out[seen].sources.push(source);
  };
  for (const file of Array.isArray(task?.files) ? task.files : []) add(file, "row");
  const text = String(prompt ?? "").replace(/\\/g, "/");
  const forbiddenByPronoun = pronounProhibitions(text);
  for (const match of text.matchAll(FILE_RE)) {
    const file = match[1];
    const index = (match.index ?? 0) + match[0].lastIndexOf(file);
    if (forbiddenByPronoun.has(index)) continue;
    if (prohibitionAt(text, index, file)) continue;
    add(file, "brief");
  }
  return out.slice(0, cap);
}

/**
 * The files a cut will touch: the row's own claim first, then every repo path the brief names, in the order they
 * appear and without duplicates. Bounded by `cap`; a token that is not a plausible repo path is ignored, and a path
 * named only inside a prohibition is not in the set.
 * @returns {string[]}
 */
export function cutFiles({ prompt = "", task = null, cap = CUT_FILES_CAP } = {}) {
  return cutFileSources({ prompt, task, cap }).map((claim) => claim.file);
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
