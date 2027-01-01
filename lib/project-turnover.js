// A project's turnover branches: the branches its work rolls up into before anybody lands it, the policy that governs
// adding a new one, and the one key a feature may be filed under.
//
// WHERE IT LIVES. On the project's entry in `config.json`, beside `mainBranch` and the push controls. A project's
// entry is already the reader's record of what that project IS, and this is the same kind of fact: branch names one
// reader typed about one project, which have to survive a restart and travel with the file. lib/projects.js merges
// those entries onto the scanned repository by NAME, so the names written here are on the board record every reader
// downstream sees (the settings bar, the cut, the landing paragraph) without a second lookup.
//
// WHY IT EXISTS. A tree's parent used to be whichever branch the project's checkout happened to be standing on
// (`lib/jobs.js` startRefOf). For a repo whose checkout sits on master that is master, so every tree was briefed
// "push the branch and open a pull request" - which is how child branches of an unpublished turnover branch reached
// the shared remote. A project that names its turnover branch here is cut FROM that branch instead, and the worker is
// told to merge back into it locally.
//
// THE SHAPE, and both halves of it are deliberate:
//
//   turnoverBranches[]  the list, in the order the project uses it. Each entry is a branch name, or
//                       `{ branch, key }` when it belongs to one feature. `turnoverBranch`, the OLD single key, is
//                       read as one entry, so every config written before this list existed keeps working.
//   turnoverPolicy      free | ask | one-per-feature, default ask.
//                         free              a new turnover branch is added at once.
//                         ask               adding one parks on the panel's permission card.
//                         one-per-feature   the same, PLUS one branch per key: a second branch for a key that already
//                                           has one is refused by name and the existing branch is offered instead.
//
// READING IS FORGIVING (the panel must still boot on a hand-edited file: a number, an object, a duplicate, a bare
// `refs/heads/` prefix and a trailing slash all read as the name they mean, or are dropped); WRITING IS STRICT
// (`validateTurnoverBranches` refuses a name git cannot carry, a duplicate, and a key that cannot be a key), because a
// save that silently changes what the reader typed is a lie about what was stored.
//
// THE KEY is the task or initiative id a cut names (`turnoverKey`). It is the one-per-feature join: a cut for
// `task 186` asks `turnoverLookup` for that key's branch first, so two cuts for one feature cannot quietly start from
// two different turnover branches.
//
// A key DERIVED FROM A QUEUE ROW carries the assistant whose queue holds the row (`task assistant-2#12`), because a row
// id is a number in one queue: without that segment two assistants' row 12 are one key on one project, and the second
// cut reuses the first one's container instead of cutting its own. A key written the old way (`task 12`) is still read
// and still answers its row's qualified key, so the branches filed before this change keep working.
//
// This file is pure: no git, no config write, no server. The write itself is `setProjectTurnover` in the composition
// root, and the wire shape is routes/project-turnover.js.

import { BASE_REF_KINDS, baseRefKindFrom, validateBaseRefKind } from "./base-ref-kind.js";
import { camelPhrase } from "./tree-slug.js";

/** How long a branch name may be, after whitespace collapses. Git's own limit is far higher; this is a settings field. */
export const TURNOVER_MAX_CHARS = 120;

/** How long a feature key may be. A task id, an initiative id, or a short human key - not a paragraph. */
export const TURNOVER_KEY_MAX_CHARS = 120;

// THE TREE A TURNOVER BRANCH STANDS IN, and the one place that spelling is decided. The container's cut, the question
// that asks before it, and the debt a SPAWN FROM line writes all have to name the SAME directory: the answer starts the
// worker in the tree the question named, and the intent is settled against the tree the cut made. A second copy of this
// `path.join(repo, ".worktrees", branch.replace(...))` is how the two would drift. Forward slashes and no trailing
// slash, like every other tree path the panel records.
export function turnoverTreePath(projectPath, branch) {
  const repo = String(projectPath || "").split("\\").join("/").replace(/\/+$/, "");
  const name = String(branch || "").trim().replace(/[\\/]+/g, "-");
  if (!repo || !name) return "";
  return `${repo}/.worktrees/${name}`;
}

/** Names that are a project's destination, never its turnover branch. The same set lib/parents.js refuses. */
export const LANDING_NAMES = ["main", "master", "trunk", "develop"];

// The three policies, in the order the settings field draws them, and the words the page uses for each.
export const TURNOVER_POLICIES = ["free", "ask", "one-per-feature"];
export const DEFAULT_TURNOVER_POLICY = "ask";

export const TURNOVER_POLICY_INFO = [
  { id: "free", label: "free - add a turnover branch without asking" },
  { id: "ask", label: "ask - a new turnover branch waits for your answer" },
  { id: "one-per-feature", label: "one per feature - ask, and refuse a second branch for the same key" },
];

const collapse = (value) => String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();

// A ref name git can carry: no spaces, no `~^:?*[\`, no `..`, no leading/trailing slash, no `.lock` tail, no `@{`.
// Deliberately a refusal list rather than a full re-implementation of `git check-ref-format`: the panel asks this
// before a write, and git refuses the rest at the cut with its own sentence.
const BAD_REF = /[\s~^:?*[\]\\]|\.\.|\/\/|^\/|\/$|\.lock$|@\{|^-/;

/** The READ side: whatever the file holds, answered as a branch name or "". */
export function turnoverBranchFrom(value) {
  if (typeof value !== "string") return "";
  const text = collapse(value).replace(/^refs\/heads\//i, "").replace(/\/+$/, "");
  if (!text || text === "HEAD") return "";
  return text.slice(0, TURNOVER_MAX_CHARS);
}

/** The WRITE side: the name a POST asked to store, or the reason it cannot be stored. */
export function validateTurnoverBranch(value) {
  // Clearing is a real answer: a project that has stopped using a turnover branch sends "" (or null) and the key goes.
  if (value === null || value === undefined) return { branch: "" };
  if (typeof value !== "string") return { error: "turnoverBranch must be a branch name, or \"\" to clear it" };
  const text = collapse(value).replace(/^refs\/heads\//i, "");
  if (!text) return { branch: "" };
  if (text.length > TURNOVER_MAX_CHARS) {
    return { error: `the turnover branch name is ${text.length} characters - the cap is ${TURNOVER_MAX_CHARS}` };
  }
  if (text === "HEAD") return { error: "HEAD is not a branch - name the branch its work rolls up into" };
  if (LANDING_NAMES.includes(text.toLowerCase())) {
    return { error: `${text} is a landing branch, not a turnover branch - a turnover branch is where a tree's work rolls up before it lands` };
  }
  if (BAD_REF.test(text) || text.includes(" ")) {
    return { error: `\`${text}\` is not a branch name git can carry (no spaces, no ~^:?*[\\ , no .lock tail)` };
  }
  if (text === "." || text.endsWith(".")) return { error: `\`${text}\` is not a branch name git can carry` };
  return { branch: text };
}

/** A key as the one-per-feature rule reads it: one line, capped, or "". A task id and an initiative id are strings. */
export function turnoverKeyFrom(value) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string" && typeof value !== "number") return "";
  return collapse(value).slice(0, TURNOVER_KEY_MAX_CHARS);
}

// A TURNOVER BRANCH THAT LANDED IS STILL A TURNOVER BRANCH (queue row 1390).
//
// Here the turnover branch is what merges into main, and GitHub deletes a merged pull request's head branch. So the
// registry keeps a name whose branch no longer exists - measured 2026-12-22: 100 of agent-worktree-gui's 169 names -
// and the name must stay, because the branch carries the PARENT record that hangs child trees under their container
// (parents.json and branch-parents.json read exactly these names). What was missing was the fact that says WHY it is
// gone: `releasedAt` (the ISO instant its pull request merged) and `releasedPr` (that pull request's number). Both are
// optional, and an entry that carries neither reads exactly as it always did.
//
// A RELEASE IS NOT AN ABSENCE. An absent entry is one whose branch vanished without a landing record; a released one
// landed, and the difference is what the bar says in one grey row instead of a sentence about a lost tip.

// A STAMP IS PARSED ONCE PER DISTINCT VALUE (queue row 1820). `releasedAtFrom` is the leaf the panel's own hold record
// names most often, and it is a pure function of one value: `entriesFrom` hands it the same stamps on every read, and
// the read itself is on the snapshot's path for every project on every build. `Date.parse` is the cost, so the answer
// is kept per input. The memo is bounded twice - by a slot count and by the length of a value worth a slot - because a
// panel that runs for days must not grow a cache of strings, and a value longer than a stamp is not a stamp.
const STAMP_MEMO_CAP = 4096;
const STAMP_MEMO_MAX_CHARS = 128;
const stampMemo = new Map();
let stampParses = 0;
let stampHits = 0;

/** The instant a release stamp names, as an ISO string, or "" when the value is not a date. The READ side. */
export function releasedAtFrom(value) {
  if (value === null || value === undefined) return "";
  const text = String(value).trim();
  if (!text) return "";
  // Only a plain string is memoised: `String(value)` of an object with a stateful `toString` is not a value a cache can
  // key, and it is not a shape a stamp is written in.
  const memoable = typeof value === "string" && text.length <= STAMP_MEMO_MAX_CHARS;
  if (memoable) {
    const hit = stampMemo.get(text);
    if (hit !== undefined) {
      stampHits += 1;
      return hit;
    }
  }
  stampParses += 1;
  const ms = Date.parse(text);
  const answer = Number.isFinite(ms) ? new Date(ms).toISOString() : "";
  if (memoable) {
    if (stampMemo.size >= STAMP_MEMO_CAP) stampMemo.clear();
    stampMemo.set(text, answer);
  }
  return answer;
}

/** A release stamp's pull request number, or 0 when the value is not a positive integer. The READ side. */
export function releasedPrFrom(value) {
  if (value === null || value === undefined || value === "") return 0;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * Whether an entry carries a release stamp: a merged pull request whose head branch was deleted. Either field makes it
 * one - a record that carries only the number still says the branch landed - and every reader asks this, never the
 * fields, so the two cannot disagree about which entries are released.
 */
export function releasedEntry(entry) {
  return Boolean(entry && (releasedAtFrom(entry.releasedAt) || releasedPrFrom(entry.releasedPr)));
}

/** The save's copy of a release stamp: the two fields an entry carries, in the order the file writes them. */
export function releasedFields(entry) {
  const at = releasedAtFrom(entry?.releasedAt);
  const pr = releasedPrFrom(entry?.releasedPr);
  return { ...(at ? { releasedAt: at } : {}), ...(pr ? { releasedPr: pr } : {}) };
}

/** The WRITE side of `releasedAt`: it must parse as a date, or it is refused with the shape a save should send. */
export function validateReleasedAt(value) {
  if (value === null || value === undefined) return { releasedAt: "" };
  const text = String(value).trim();
  if (!text) return { releasedAt: "" };
  const at = releasedAtFrom(text);
  if (!at) return { error: `releasedAt must be the ISO time its pull request merged (got ${JSON.stringify(value)})` };
  return { releasedAt: at };
}

/** The WRITE side of `releasedPr`: an integer or nothing, because a pull request number is a count of one thing. */
export function validateReleasedPr(value) {
  if (value === null || value === undefined) return { releasedPr: 0 };
  const text = String(value).trim();
  if (!text) return { releasedPr: 0 };
  const pr = releasedPrFrom(text);
  if (!pr) return { error: `releasedPr must be the pull request's number as an integer (got ${JSON.stringify(value)})` };
  return { releasedPr: pr };
}

// A RELEASED TREE IS NOT A RELEASED BRANCH (queue row 1478).
//
// The stamp above says the BRANCH landed and the merge deleted its head. This one says something else: the container's
// WORKTREE was released while the branch stood, so the name still resolves and nothing stands on it. Measured
// 2026-12-23: `20261222_2348_ASSISTANT-2_oauth2BranchTriage` resolved two commits ahead of master with no worktree,
// and the board drew it as a live container whose row carried no press - the ledger counted a container live when its
// BRANCH resolved, never when a worktree existed.
//
// The state itself is a fact the panel measures every pass (a worktree stands on the branch, or none does); these two
// fields are the RECORD of how it got that way - `treeReleasedAt` the instant the panel saw the tree go and
// `treeReleasedSha` the tip the branch carried then. A name with no record is a container that was never started, and
// the row says that instead of claiming a release nobody made.
const cleanSha = (value) => {
  const sha = String(value ?? "").trim().toLowerCase();
  return /^[0-9a-f]{7,64}$/.test(sha) ? sha : "";
};

/** The instant a tree-release record names, as an ISO string, or "" when the value is not a date. The READ side. */
export function treeReleasedAtFrom(value) {
  return releasedAtFrom(value);
}

/** The tip a tree-release record names, lower case, or "". The READ side. */
export function treeReleasedShaFrom(value) {
  return cleanSha(value);
}

/** Whether an entry records a released WORKTREE: the two fields the state's `no-tree` answer is written with. */
export function treeReleasedEntry(entry) {
  return Boolean(entry && (treeReleasedAtFrom(entry.treeReleasedAt) || treeReleasedShaFrom(entry.treeReleasedSha)));
}

/** The save's copy of a tree-release record, in the order the file writes them. */
export function treeReleasedFields(entry) {
  const at = treeReleasedAtFrom(entry?.treeReleasedAt);
  const sha = treeReleasedShaFrom(entry?.treeReleasedSha);
  return { ...(at ? { treeReleasedAt: at } : {}), ...(sha ? { treeReleasedSha: sha } : {}) };
}



// THE ROW KEY CARRIES ITS ASSISTANT. A queue row id is a number in ONE assistant's queue, so a key derived from a row
// names the assistant whose queue holds it: `task assistant-2#12`. Without the segment two assistants' row 12 are one
// key on one project, the first cut files a container under it, and the second cut REUSES that container instead of
// cutting its own - measured 2026-12-07, when that swallowed two SPAWN cuts. An assistant id that is not a plain
// token falls back to the bare row rather than making a key nothing can read back.
const ASSISTANT_KEY_SHAPE = /^[a-z0-9][a-z0-9._-]*$/;

/** The key a cut files under for a queue row, qualified by the assistant whose queue holds it. `""` when there is no
 *  row id. A caller that names no assistant keeps the old spelling (`task 12`), which every reader still answers. */
export function turnoverRowKey(rowId, assistantId = "") {
  const id = Math.trunc(Number(rowId));
  if (!Number.isFinite(id) || id <= 0) return "";
  const who = String(assistantId ?? "").trim().toLowerCase();
  return who && ASSISTANT_KEY_SHAPE.test(who) ? `task ${who}#${id}` : `task ${id}`;
}

/** The two halves of a row key - `{ assistantId, row }` - or null when the value is not one. The assistant is `""` for
 *  a key written the old way (`task 12`), which is a spelling every reader still answers. */
export function turnoverRowKeyParts(value) {
  const key = turnoverKeyFrom(value);
  const qualified = /^task\s+([a-z0-9][a-z0-9._-]*)\s*#\s*([0-9]+)$/i.exec(key);
  if (qualified) return { assistantId: qualified[1].toLowerCase(), row: Number(qualified[2]) };
  const bare = /^task\s+([0-9]+)$/i.exec(key);
  if (bare) return { assistantId: "", row: Number(bare[1]) };
  return null;
}

// One entry, read forgivingly: a bare string is a branch; an object with a `branch` carries its key when it has one and
// its release stamp when it has one (queue row 1390). A stamp that does not parse is IGNORED rather than refusing the
// whole entry: a hand-edited file must not hide a branch from the board, and the next check stamps it properly.
function entryFrom(value) {
  if (typeof value === "string") {
    const branch = turnoverBranchFrom(value);
    return branch ? { branch, key: null } : null;
  }
  if (value && typeof value === "object" && typeof value.branch === "string") {
    const branch = turnoverBranchFrom(value.branch);
    if (!branch) return null;
    const key = turnoverKeyFrom(value.key);
    return { branch, key: key || null, ...releasedFields(value), ...treeReleasedFields(value) };
  }
  return null;
}

// A list read forgivingly: anything that is not an array is one entry, duplicates are dropped (the first spelling
// wins), and an entry that cannot be a branch is skipped rather than dropping the whole project record.
function entriesFrom(value) {
  const raw = Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const entry = entryFrom(item);
    if (!entry) continue;
    const key = entry.branch.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

// A PROJECT'S TURNOVER LIST IS READ ONCE PER RECORD, NOT ONCE PER CALL (queue row 1820).
//
// `turnoverBranchesOf` is the question every reader of a project's containers asks: the snapshot's own decoration
// (`withTurnoverRefs` in server.js, per project, on every snapshot build), the settings bar, the cut's lookup, the
// prune, the retirement, and the project record build. Each ask re-read every entry, and reading one entry runs
// `releasedFields` and `treeReleasedFields` - a date parse and a sha check per release stamp. On this board's own
// config that is 952 entries and 627 stamps, per snapshot build.
//
// The cache is keyed by the project NAME and invalidated by the ENTRIES the list was built from - their identity, one
// pointer compare each - so an unchanged record answers in O(1) and a changed one is re-read on its next ask. A
// REPLACED array is a new identity, and a writer that PUSHES into the record's own array keeps the identity while
// adding an entry, which is what `rememberTurnoverFor` does when a cut files its branch under its key: comparing the
// array alone answered the empty list for a project that had just gained a container (test/landing-cut.test.js pins
// it), so the elements are compared too.
const LIST_MEMO_CAP = 128;
const listMemo = new Map();
let listBuilds = 0;
let listHits = 0;

// The same entries, by identity: the array is the record's own, or a copy of it taken when the list was parsed, so a
// push, a pop, a splice or a swapped element all differ, and no element's fields are read to see it.
function sameEntries(cached, raw) {
  if (cached === raw) return true;
  if (!Array.isArray(cached) || !Array.isArray(raw) || cached.length !== raw.length) return false;
  for (let i = 0; i < cached.length; i += 1) if (cached[i] !== raw[i]) return false;
  return true;
}

// The parsed list a record answers with. The caller's copy is taken in turnoverBranchesOf, so a reader that sorts or
// filters what it was handed cannot reorder the memo.
function projectList(project) {
  const name = String(project?.name ?? "").trim();
  const raw = project?.turnoverBranches;
  const single = project?.turnoverBranch;
  if (name) {
    const hit = listMemo.get(name);
    if (hit && hit.single === single && sameEntries(hit.refs, raw)) {
      listHits += 1;
      return hit.list;
    }
  }
  const list = entriesFrom(raw);
  const one = turnoverBranchFrom(single);
  if (one && !list.some((entry) => entry.branch.toLowerCase() === one.toLowerCase())) {
    list.push({ branch: one, key: null });
  }
  if (name) {
    // A cap on the PROJECTS remembered, not a TTL: a project record that has not moved is exactly the case this exists
    // for, and a panel that has seen more than a hundred projects in its life must not keep every one of them.
    if (!listMemo.has(name) && listMemo.size >= LIST_MEMO_CAP) listMemo.delete(listMemo.keys().next().value);
    listMemo.set(name, { refs: Array.isArray(raw) ? raw.slice() : raw, single, list });
  }
  listBuilds += 1;
  return list;
}

/** The project's branches, in order: the list first, then the old single key when it is not already one of them. */
export function turnoverBranchesOf(project) {
  return projectList(project).slice();
}

/**
 * What the two memos did, counted since the process started: the sizes they hold, how many lists were parsed, and how
 * many asks were answered from a cached one. This is the number a measurement quotes to say a read stopped paying for
 * the parse (queue row 1820); nothing in the panel decides anything with it.
 */
export function turnoverMemoStats() {
  return {
    cap: { lists: LIST_MEMO_CAP, stamps: STAMP_MEMO_CAP },
    lists: { held: listMemo.size, builds: listBuilds, hits: listHits },
    stamps: { held: stampMemo.size, parses: stampParses, hits: stampHits },
  };
}

/** The project's primary turnover branch: the first entry, or "" when it has none. */
export function turnoverBranchOf(project) {
  return turnoverBranchesOf(project)[0]?.branch || "";
}

/**
 * A LIST'S SIGNATURE: one line per entry, in the list's own order, carrying every field a save can move. Two lists with
 * the same signature are the same list, and a retirement write compares the list it planned from with the list the file
 * holds before it writes anything (queue row 1465, the `expect` guard on setProjectTurnover). Order is part of the
 * signature because the FIRST entry is the project's primary branch, and a save that reorders the list has moved it.
 */
export function turnoverListSignature(entries) {
  return (Array.isArray(entries) ? entries : [])
    .map((entry) => `${String(entry?.branch ?? "").trim().toLowerCase()}|${entry?.key || ""}|${entry?.releasedAt || ""}|${entry?.releasedPr || ""}|${entry?.treeReleasedAt || ""}|${entry?.treeReleasedSha || ""}`)
    .join("\n");
}

// THE KEYS ONE FEATURE ANSWERS TO. The key of a per-initiative list is the INITIATIVE ID itself, and a cut may name
// it either bare (`init_mx0hbwc0_eqq4ly`) or the way lib/features/spawn.js spells an initiative (`initiative
// init_mx0hbwc0_eqq4ly`). Both are the same feature, so both forms match - and nothing else does: a task key is not
// renamed into an initiative key, because the two are different features and a match between them would file one
// feature's work under another's branch.
function keyForms(key) {
  const wanted = turnoverKeyFrom(key).toLowerCase();
  if (!wanted) return [];
  const prefix = "initiative ";
  const bare = wanted.startsWith(prefix) ? wanted.slice(prefix.length).trim() : wanted;
  return bare && bare !== wanted ? [wanted, bare] : [wanted];
}

/** True when two keys name the same feature: `initiative <id>` and `<id>` are one key, a row key and the same row
 *  keyed without its assistant are one key, and anything else is exact. */
export function sameTurnoverKey(a, b) {
  // A ROW'S TWO SPELLINGS. `task 12` is how every row key was written before the assistant became part of it, and the
  // project records written then name real containers. A qualified key (`task assistant-2#12`) therefore answers the
  // BARE entry for the same row, or the first cut after this change would file a second container for work that
  // already has one - breaking an existing branch silently, which is the one thing this must not do.
  //
  // Two keys that BOTH name an assistant are the same feature only when the assistants agree: that segment is exactly
  // what makes two assistants' row 12 two features, and matching them here would put the swallow back.
  const leftRow = turnoverRowKeyParts(a);
  const rightRow = turnoverRowKeyParts(b);
  if (leftRow && rightRow) {
    return (
      leftRow.row === rightRow.row &&
      (!leftRow.assistantId || !rightRow.assistantId || leftRow.assistantId === rightRow.assistantId)
    );
  }
  const left = keyForms(a);
  const right = keyForms(b);
  return left.length > 0 && right.length > 0 && left.some((form) => right.includes(form));
}

/** The branch filed under one feature key, or "" when the project has none for that key. */
export function turnoverBranchForKey(project, key) {
  if (!keyForms(key).length) return "";
  return turnoverBranchesOf(project).find((entry) => entry.key && sameTurnoverKey(entry.key, key))?.branch || "";
}

/**
 * THE SENTENCE a cut refuses with when another project already files its campaign key (rule 5). One function, so
 * the spawner's own check (lib/jobs.js `makeWorktree`, `cutTurnoverTreeFor`), the assistant's pre-cut check and the
 * line's dry run cannot word the same obstacle three ways - the dry run answering `ok` for a line the cut refused
 * was the gap queue row 1052 measured.
 * @returns {{check:string, code:string, reason:string, remedy:string}|null} null when the key is this project's
 */
export function campaignOwnerRefusal({ key = "", owner = null, project = null } = {}) {
  const wanted = turnoverKeyFrom(key);
  if (!wanted || !owner?.project) return null;
  const where = `${owner.project}${owner.branch ? ` (${owner.branch})` : ""}`;
  const mine = String(project?.name ?? project ?? "").trim();
  const forThis = mine ? `, so no tree was cut for ${mine}` : "";
  return {
    check: "campaign",
    code: "campaign-owned",
    reason:
      `the campaign \`${wanted}\` is already filed on project ${where} - one campaign belongs to one project${forThis}. ` +
      `Start the work in ${owner.project}, or give this one its own key`,
    remedy: `write the SPAWN on ${owner.project}'s project, or use \`ROW <id>\` in place of the leading id so the cut files under no campaign key, or name a key of its own`,
  };
}

/**
 * RULE 5: ONE CAMPAIGN, ONE PROJECT. A turnover key names ONE campaign - a queue row, a task or an initiative - and a
 * campaign lives in one project. The lookup every cut asks (`turnoverBranchForKey`) is scoped to a single project, so
 * without this the same key is accepted by every project in the registry: the second one cuts its own container and its
 * own child, and one piece of work becomes two campaigns in two repositories.
 *
 * `projects` is the whole registry and `project` the cut's target. Answers the FIRST other project that already files
 * this key (`{ project, branch, key }`), or null when the key belongs to the target, to nobody, or to no project at
 * all. Nothing is read from git: a key is filed on the project record when its container is cut, and that record is
 * the fact this rule reads.
 */
export function turnoverKeyOwner({ projects = [], project = null, key = "" } = {}) {
  const wanted = turnoverKeyFrom(key);
  if (!wanted) return null;
  const mine = String(project?.name ?? project ?? "").trim().toLowerCase();
  for (const other of projects || []) {
    const name = String(other?.name ?? "").trim();
    if (!name || name.toLowerCase() === mine) continue;
    const branch = turnoverBranchForKey(other, wanted);
    if (branch) return { project: name, branch, key: wanted };
  }
  return null;
}

// ---- the feature container's own branch: its name, and the policy that decides whether a cut makes one ----
//
// A turnover branch is the name of one FEATURE'S CONTAINER (lib/branch-kind.js). A cut that needs one - an
// implementation asked for with a main parent, and the auto-cut that stands behind it - asks `planTurnoverCut`:
//
//   reuse    the project already files a branch under this task or initiative key. The cut uses it; nothing is
//            created, nothing is asked, and a second cut for one feature cannot start from a second branch.
//   cut      no branch for this key, and `free`: the branch is made at once.
//   ask      no branch for this key, and `ask` or `one-per-feature`: the branch creation is the reader's answer on
//            the panel's permission card. `one-per-feature` with a key that already has a branch was answered above.
//
// The NAME is derived, never typed by the reader, and its shape follows the key (row 796):
//
//   YYYYMMDD_HHMM_<phrase>              the key is the panel's OWN queue row (`TASK-796`): the ticket half would say
//                                       only what the row already is, and the phrase is the name a reader reads.
//   YYYYMMDD_HHMM_ASSISTANT-<n>_<phrase>
//                                       the key is a queue row that NAMES the assistant whose queue holds it
//                                       (`task assistant-2#12`): a row id is a number in one queue, so the assistant is
//                                       the one segment that tells two assistants' row 12 apart, and the name keeps it.
//   YYYYMMDD_HHMM_<TICKET>_<phrase>     the key is a real ticket (`DMR-39015`): the ticket is the one part a reader
//                                       outside this board can look up, so it stays in front of the phrase.
//
// The timestamp stays in every shape, because the turnover resolver (lib/turnover-base.js), the cleanup pass and
// `land:one` all order candidates by it - it is the only part of the name that is a time rather than a subject. The
// phrase is one camelCase token built by lib/tree-slug.js `camelPhrase`, the same rule the push gate accepts, so a
// name this function makes is a name the gate passes. The legacy shapes a live branch may carry
// (`YYYYMMDD_HHMM_TASK-796_lower-case-slug`) still pass that gate and still read as turnover branches. Pure: no git,
// no clock of its own (the caller passes `at`).

/** How long the derived branch name's legacy slug may be. Kept for the hyphenated names the panel used to make. */
export const TURNOVER_SLUG_MAX = 24;

// The ticket half the turnover shape requires: letters, a dash, digits.
const TICKET_SHAPE = /^[A-Z][A-Z0-9]+-[0-9]+$/;

// A stable number for a key that carries none, so a derived branch name is legal and the same feature keeps the same
// ticket segment. FNV-1a, six digits: the value is a label, not a security primitive.
function keyNumber(key) {
  let h = 2166136261;
  for (const ch of String(key)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1000000;
}

/** The id segment of a derived turnover branch: `TASK-186` for a bare queue row, `ASSISTANT-2` for a row key that
 *  names the assistant whose queue holds it, `DMR-44001` for a real ticket, and `KEY-<six digits>` for a key with no
 *  number. */
export function turnoverTicketFrom(value) {
  // A ROW KEY IS READ AS A ROW, not as words and digits: `task assistant-2#12` would otherwise come back as
  // `ASSISTANT-2` by luck of the last number in the text, and `task 12` as nothing at all. The assistant's own number
  // is the segment (`ASSISTANT-2`), and a row keyed without one keeps `TASK-12` exactly as it always was.
  const row = turnoverRowKeyParts(value);
  if (row) {
    if (!row.assistantId) return `TASK-${row.row}`;
    const digits = /([0-9]+)$/.exec(row.assistantId);
    return `ASSISTANT-${digits ? Number(digits[1]) : keyNumber(row.assistantId)}`;
  }
  const key = turnoverKeyFrom(value);
  const direct = key.replace(/\s+/g, "-").toUpperCase();
  if (TICKET_SHAPE.test(direct)) return direct;
  const words = key.toUpperCase().match(/[A-Z][A-Z0-9]*/g) || [];
  const digits = key.match(/[0-9]+/g) || [];
  if (words.length && digits.length) {
    const word = words[words.length - 1];
    if (/^[A-Z][A-Z0-9]+$/.test(word)) return `${word}-${Number(digits[digits.length - 1])}`;
  }
  return `KEY-${keyNumber(key || "work")}`;
}

/** The slug half of the LEGACY name: the cut's own words, lowercased and hyphenated. Kept because the panel made
 *  these names for months and a live branch of this shape must still read as one. New names use `camelPhrase`. */
export function turnoverSlugFrom(value) {
  const slug = String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .replace(/[-._]{2,}/g, "-")
    .slice(0, TURNOVER_SLUG_MAX)
    .replace(/[-._]+$/, "");
  return slug || "work";
}

// The panel's OWN queue row as the id half spells it, in its two forms.
//
//   TASK-<n>        a BARE row key (`task 796`): the id says only what the row already is, so the name drops it and the
//                   phrase alone says what the row is about - the shape row 796 asked for.
//   ASSISTANT-<n>   a row key that NAMES the assistant whose queue holds the row (`task assistant-2#12`): that segment
//                   is the one part that tells two assistants' row 12 apart, so it is deliberately NOT this shape and
//                   stays in front of the phrase. A name that dropped it would put the second assistant's container on
//                   the first one's branch - the silent swallow this segment exists to end.
const OWN_ROW_SHAPE = /^TASK-[0-9]+$/;

/** The branch a feature's container is created on, from its key, its words and the moment of the cut. */
export function turnoverNameFor({ key = "", name = "", at = new Date() } = {}) {
  const when = at instanceof Date && !Number.isNaN(at.getTime()) ? at : new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${when.getFullYear()}${pad(when.getMonth() + 1)}${pad(when.getDate())}_${pad(when.getHours())}${pad(when.getMinutes())}`;
  const ticket = turnoverTicketFrom(key);
  const phrase = camelPhrase(name) || camelPhrase(turnoverKeyFrom(key)) || "work";
  // Only a BARE own row loses its id half (`OWN_ROW_SHAPE`); every other key keeps the segment that names it, which is
  // what makes `ASSISTANT-2` part of the name and two assistants' row 12 two different branches.
  return OWN_ROW_SHAPE.test(ticket) ? `${stamp}_${phrase}` : `${stamp}_${ticket}_${phrase}`;
}

/**
 * THE DECISION a cut makes about its feature's container. `{ ok, action: reuse | cut | ask, branch, key, policy }`,
 * or `{ ok: false, code, error }` when a LANDING cut names no key at all.
 *
 * `landing` is the reader's decision of 2026-11-28: a landing task - the kind lib/branch-kind.js infers from a brief
 * that names code or a landing verb - gets its own turnover branch automatically, keyed to its task id, with NO ask.
 * A small task must never stall on a permission card, and a landing cut that names no key is refused by name with the
 * remedy rather than falling back to the checkout (which is the implementation-at-root shape the decision removes).
 * The policy still governs a MANUAL add of a branch (routes/project-turnover.js `planTurnoverSave`); it no longer parks
 * the cut itself.
 *
 * Never a silent creation under a policy that asks for a NON-landing caller: the caller cuts on `cut`, cuts on `reuse`,
 * and parks the panel's card on `ask` (the answer runs the creation and the cut it was asked about).
 */
export const LANDING_CUT_NO_KEY = "landing-no-key";

export function planTurnoverCut({ project = null, key = "", name = "", at = new Date(), landing = false } = {}) {
  const wanted = turnoverKeyFrom(key);
  const policy = turnoverPolicyOf(project);
  const existing = wanted ? turnoverBranchForKey(project, wanted) : "";
  if (existing) {
    return {
      ok: true,
      action: "reuse",
      branch: existing,
      key: wanted,
      policy,
      existing: true,
      landing: Boolean(landing),
      why: `${wanted} already has \`${existing}\` - the cut uses that branch`,
    };
  }
  if (landing && !wanted) {
    return {
      ok: false,
      action: "refuse",
      code: LANDING_CUT_NO_KEY,
      branch: null,
      key: null,
      policy,
      existing: false,
      landing: true,
      error:
        "a landing cut names no task id, so the panel cannot name the turnover branch the work rolls up into - " +
        "write the SPAWN against a queue row (`SPAWN #<id> <project>`) or name the feature with `turnoverKey`; " +
        "implementation never stands at the repository root",
    };
  }
  const branch = turnoverNameFor({ key: wanted, name, at });
  if (landing) {
    return {
      ok: true,
      action: "cut",
      branch,
      key: wanted,
      policy,
      existing: false,
      landing: true,
      automatic: true,
      why: `a landing cut creates its own turnover branch under ${wanted} - no ask, so the task never stalls`,
    };
  }
  if (policy === "free") {
    return { ok: true, action: "cut", branch, key: wanted || null, policy, existing: false, why: `free - a turnover branch for this feature is made at once` };
  }
  return {
    ok: true,
    action: "ask",
    branch,
    key: wanted || null,
    policy,
    existing: false,
    why:
      policy === "one-per-feature" && !wanted
        ? "one per feature needs a task or initiative key, so the branch creation waits for your answer"
        : `${policy} - a new turnover branch waits for your answer`,
  };
}

/** True when this project has declared at least one turnover branch. */
export function hasTurnoverBranch(project) {
  return Boolean(turnoverBranchOf(project));
}

/** The project's turnover policy, forgivingly read. An absent or unreadable value is `ask`. */
export function turnoverPolicyFrom(value) {
  const id = String(value ?? "").trim().toLowerCase();
  return TURNOVER_POLICIES.includes(id) ? id : DEFAULT_TURNOVER_POLICY;
}

/** The project record's policy, whichever shape the record has. */
export function turnoverPolicyOf(project) {
  return turnoverPolicyFrom(project?.turnoverPolicy);
}

/** The policy's row for the page: the id, its label, and what the panel then does. */
export function turnoverPolicyInfo(value) {
  const id = turnoverPolicyFrom(value);
  return TURNOVER_POLICY_INFO.find((row) => row.id === id) || TURNOVER_POLICY_INFO[1];
}

/**
 * THE WRITE side of the list. An array of branch names or `{ branch, key }` objects, answered as the entries to store
 * or the reason they cannot be: every branch must be one git can carry (the same rule a single save obeys), two
 * entries must not name the same branch, and a key must be one line. `null` and `[]` clear the list.
 *
 * A RELEASE STAMP IS CHECKED, NOT TRUSTED (queue row 1390): `releasedAt` must parse as a date and `releasedPr` must be
 * an integer, because the stamp is a claim about a pull request and a sentence-shaped value in either field would be
 * drawn as a fact. Both are optional, and a save that names neither writes an entry the reader would have written
 * before the stamp existed.
 */
export function validateTurnoverBranches(value) {
  if (value === null || value === undefined) return { entries: [] };
  if (!Array.isArray(value)) return { error: "turnoverBranches must be an array of branch names, or [] to clear it" };
  const out = [];
  const seen = new Set();
  for (const item of value) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      if (typeof item.branch !== "string") return { error: "each turnoverBranches entry must be a branch name or { branch, key }" };
      const checked = validateTurnoverBranch(item.branch);
      if (checked.error) return { error: checked.error };
      if (!checked.branch) return { error: "a turnoverBranches entry cannot be empty - remove it to clear a branch" };
      const key = turnoverKeyFrom(item.key);
      if (item.key !== undefined && item.key !== null && !key) return { error: "a turnoverBranches key must be a task or initiative id, one line" };
      const at = validateReleasedAt(item.releasedAt);
      if (at.error) return { error: at.error };
      const pr = validateReleasedPr(item.releasedPr);
      if (pr.error) return { error: pr.error };
      // THE TREE-RELEASE RECORD (queue row 1478): the instant the container's worktree went and the tip the branch
      // carried then. It is a record the panel writes and a save must carry, so it is validated like the release stamp
      // rather than dropped - an entry rebuilt without it would turn a released container back into an unstarted one.
      const treeAt = item.treeReleasedAt === null || item.treeReleasedAt === undefined ? "" : releasedAtFrom(item.treeReleasedAt);
      if (item.treeReleasedAt !== null && item.treeReleasedAt !== undefined && String(item.treeReleasedAt).trim() && !treeAt) {
        return { error: `treeReleasedAt must be the ISO time the container's worktree was released (got ${JSON.stringify(item.treeReleasedAt)})` };
      }
      const treeSha = cleanSha(item.treeReleasedSha);
      if (item.treeReleasedSha !== null && item.treeReleasedSha !== undefined && String(item.treeReleasedSha).trim() && !treeSha) {
        return { error: `treeReleasedSha must be the commit the branch carried when its worktree was released (got ${JSON.stringify(item.treeReleasedSha)})` };
      }
      const lower = checked.branch.toLowerCase();
      if (seen.has(lower)) return { error: `${checked.branch} is named twice in turnoverBranches - one entry per branch` };
      seen.add(lower);
      out.push({
        branch: checked.branch,
        ...(key ? { key } : {}),
        ...(at.releasedAt ? { releasedAt: at.releasedAt } : {}),
        ...(pr.releasedPr ? { releasedPr: pr.releasedPr } : {}),
        ...(treeAt ? { treeReleasedAt: treeAt } : {}),
        ...(treeSha ? { treeReleasedSha: treeSha } : {}),
      });
      continue;
    }
    if (typeof item !== "string") return { error: "each turnoverBranches entry must be a branch name or { branch, key }" };
    const checked = validateTurnoverBranch(item);
    if (checked.error) return { error: checked.error };
    if (!checked.branch) return { error: "a turnoverBranches entry cannot be empty - remove it to clear a branch" };
    const lower = checked.branch.toLowerCase();
    if (seen.has(lower)) return { error: `${checked.branch} is named twice in turnoverBranches - one entry per branch` };
    seen.add(lower);
    out.push({ branch: checked.branch });
  }
  return { entries: out };
}

/**
 * THE POLICY DECISION for adding branches to a project. `entries` is the list a save asks for, `key` the task or
 * initiative id the cut named (an entry may carry its own key instead).
 *
 *   { ok: true, ask: false, added: [] }          nothing new: apply the save at once
 *   { ok: true, ask: false, added }              a new branch under `free`
 *   { ok: true, ask: true, added }               a new branch under `ask` or `one-per-feature`: park the card
 *   { ok: false, refused: "one-per-feature", ... }  a second branch for a key that already has one
 *
 * The refusal names the key and OFFERS the existing branch, because the reader's alternative is to use the branch
 * they already have, and a refusal that only says "no" leaves them hunting it. Only ADDED branches are judged: editing
 * the list, removing an entry or changing the policy is not a creation and never asks.
 */
export function planTurnoverSave({ project = null, entries = [], key = "" } = {}) {
  const existing = turnoverBranchesOf(project);
  const next = entriesFrom(entries);
  const policy = turnoverPolicyOf(project);
  const have = new Set(existing.map((entry) => entry.branch.toLowerCase()));
  const added = next.filter((entry) => !have.has(entry.branch.toLowerCase()));
  const wantedKey = turnoverKeyFrom(key);
  if (policy === "one-per-feature") {
    for (const entry of added) {
      const asked = entry.key || wantedKey;
      if (!asked) continue;
      const prior = existing.find((row) => row.key && sameTurnoverKey(row.key, asked));
      if (prior && prior.branch.toLowerCase() !== entry.branch.toLowerCase()) {
        return {
          ok: false,
          refused: "one-per-feature",
          policy,
          key: asked,
          existing: prior.branch,
          error: `one turnover branch per feature: "${asked}" already has \`${prior.branch}\` - use that branch, or name a different key`,
        };
      }
    }
  }
  if (!added.length) return { ok: true, ask: false, added: [], policy };
  if (policy === "free") return { ok: true, ask: false, added, policy };
  return { ok: true, ask: true, added, policy };
}

/** The project record's BASE-REF KIND, whichever shape the record has. A project that names a turnover branch and states no
 *  kind reads as `turnover`, so every config written before this key existed keeps its behaviour. */
export function baseRefKindOf(project) {
  return baseRefKindFrom(project?.baseRefKind, { turnoverBranch: turnoverBranchOf(project) });
}

/** The one answer the cut asks for as a kind: the registry's record first, the config row second (a project the scan
 *  has not merged yet still answers), and the named-turnover derivation when neither states a kind. */
export function baseRefKindLookup({ registry = null, config = null } = {}) {
  return (name) => {
    const wanted = String(name ?? "").trim();
    if (!wanted) return "checkout";
    const registered = (registry?.projects || []).find((p) => p && p.name === wanted) || null;
    const configured = registered || (config?.projects || []).find((p) => p && p.name === wanted) || null;
    return baseRefKindOf(configured);
  };
}

export { BASE_REF_KINDS, validateBaseRefKind };

// The lookup a CUT asks: "which branch does a tree for this project start from?" Read from the live registry first
// (that is the record the settings save updates, so the very next SPAWN sees the new name without a restart) and from
// the config row second (a project the scan has not merged yet still answers). "" for an unknown project or a blank
// name, which is what makes a cut fall back to the checkout's own ref exactly as it did before this setting existed.
//
// The optional second argument is the KEY a cut names (a task or initiative id). A key resolves ONLY the entry filed
// under that key: `turnoverBranches` is a per-feature registry, and falling back to the project's primary branch is
// how a cut for row 402 started from TASK-405's branch (the primary entry) while its own key had none. A key with no
// entry answers "" and the cut makes its own container, keyed; it never borrows another feature's branch. A caller
// that passes no key gets the project's ONLY branch - and "" from a list that is filed per key, because the first
// entry of a keyed list is nobody's answer (the reader's refinement of 2026-11-28).
//
// It is a function rather than a copied value because a copy taken at boot would go stale on the first save; and it is
// here rather than inline in the composition root so the rule "registry, then config, then nothing" is testable.
// The optional third seam is the CHECK the panel ran (queue row 1217): `resolved(name)` answers the `turnoverRef` stamp
// the last ref read left for that project (`{ byBranch: { lowername: { state, branch, ... } } }`). It is how a lookup
// that has no git of its own stops answering a branch the check found ABSENT, and follows one it found RENAMED, so a
// SPAWN never starts from a name the board has already stopped offering. Absent or null, the lookup reads exactly as
// it always did: the config row is the only answer, which is what a project the scan has not reached yet has.
export function turnoverLookup({ registry = null, config = null, resolved = null } = {}) {
  return (name, key = "") => {
    const wanted = String(name ?? "").trim();
    if (!wanted) return "";
    const registered = (registry?.projects || []).find((p) => p && p.name === wanted) || null;
    const configured = registered || (config?.projects || []).find((p) => p && p.name === wanted) || null;
    const stamp = typeof resolved === "function" ? resolved(wanted) : null;
    const byBranch = stamp && stamp.byBranch && typeof stamp.byBranch === "object" ? stamp.byBranch : {};
    const recordOf = (branch) => byBranch[String(branch ?? "").trim().toLowerCase()] || null;
    // A BRANCH THAT IS GONE IS NOT A BASE, whether it vanished (absent) or LANDED (released, queue row 1390): both
    // mean `git branch --list` answers nothing, so a SPAWN cut from either would fail at the cut. A released entry is
    // recognised from the registry's own stamp even before a check has run over it, because the entry carries the fact.
    const gone = (branch) => {
      const state = recordOf(branch)?.state;
      if (state === "absent" || state === "released") return true;
      if (state === "live" || state === "renamed" || state === "no-tree") return false;
      const name = String(branch ?? "").trim().toLowerCase();
      return turnoverBranchesOf(configured).some((entry) => String(entry.branch || "").trim().toLowerCase() === name && releasedEntry(entry));
    };
    const followed = (branch) => {
      const record = recordOf(branch);
      return record && record.state === "renamed" && record.branch ? String(record.branch).trim() : branch;
    };
    const wantedKey = turnoverKeyFrom(key);
    if (wantedKey) {
      const branch = turnoverBranchForKey(configured, wantedKey);
      if (!branch || gone(branch)) return "";
      return followed(branch);
    }
    // NO KEY IS NOT THE FIRST ENTRY. A list that files its branches per initiative answers only a NAMED key: taking
    // entry one for a cut that named nothing is how every row's tree ended up hanging under one branch, and the reader
    // ruled it out on 2026-11-28. The cut then has no container, and the cut's own rules say so by name (a landing cut
    // is refused for a missing key; an implementation cut at the repository root is refused too), which is louder than
    // a branch nobody chose. A list with ONE entry, or with no key anywhere, keeps the old answer: there is nothing to
    // choose between, so the single branch is the project's turnover branch in the only sense it has. A dead FIRST
    // entry is skipped rather than answered - the presentation's `turnoverBranch` is the first offered branch, and the
    // two surfaces must name the same one.
    const list = turnoverBranchesOf(configured);
    if (list.length > 1 && list.some((entry) => entry.key)) return "";
    for (const entry of list) {
      const branch = String(entry.branch || "").trim();
      if (!branch || gone(branch)) continue;
      return followed(branch);
    }
    return "";
  };
}

// The `projects[]` ROW, as the settings writer leaves it: the SAME row with only the turnover fields moved, or - for a
// project config.json does not name yet - `{ name }` plus those keys.
//
// `branch` may be one name (the old single-key save) or an ARRAY of names / `{ branch, key }` entries (the list save).
// The array writes `turnoverBranches` and removes the old `turnoverBranch`, so the file never carries two answers to
// one question; the single name writes `turnoverBranch` and removes the list, because that save IS the whole list.
//
// A new row carries NO PATH, for the reason lib/push-permissions.js `projectPushRow` states: the board keys a
// project by NAME and discovery merges this row onto the repository it scanned by that name, so a path written here
// is a second copy of a fact the scan already owns.
//
// An EMPTY name REMOVES the key rather than storing "": the field is optional, absence is its empty value, and a
// file that has never held a turnover branch should not grow a key per project the reader opened once. A kind is
// written only when the caller names one, and the derived kind (a named branch, or the checkout) is never written:
// absence already reads as that answer. The policy is written only when it differs from the default `ask`, for the
// same reason.
export function projectTurnoverRow(existing, name, branch, kind = undefined, options = undefined) {
  const row = existing && typeof existing === "object" ? { ...existing } : { name: String(name ?? "").trim() };
  const policy = options && typeof options === "object" && options.policy !== undefined ? turnoverPolicyFrom(options.policy) : undefined;
  if (branch !== undefined) {
    if (Array.isArray(branch)) {
      const entries = entriesFrom(branch);
      if (entries.length) {
        // AN ENTRY WITH A RELEASE STAMP IS AN OBJECT, never the bare string a keyless entry is written as: the stamp is
        // the fact that its pull request merged and its head was deleted (queue row 1390), and a string cannot carry it.
        row.turnoverBranches = entries.map((entry) =>
          entry.key || releasedEntry(entry) || treeReleasedEntry(entry)
            ? { branch: entry.branch, ...(entry.key ? { key: entry.key } : {}), ...releasedFields(entry), ...treeReleasedFields(entry) }
            : entry.branch,
        );
        delete row.turnoverBranch;
      } else {
        delete row.turnoverBranches;
        delete row.turnoverBranch;
      }
    } else {
      const named = turnoverBranchFrom(branch);
      if (named) row.turnoverBranch = named;
      else delete row.turnoverBranch;
      // A single-name save is the whole list, so a stale array from a hand-edited file must not outlive it.
      delete row.turnoverBranches;
    }
  }
  if (policy !== undefined) {
    if (policy !== DEFAULT_TURNOVER_POLICY) row.turnoverPolicy = policy;
    else delete row.turnoverPolicy;
  }
  const namedForKind = branch === undefined ? turnoverBranchOf(row) : Array.isArray(branch) ? turnoverBranchOf({ turnoverBranches: branch }) : turnoverBranchFrom(branch);
  if (kind !== undefined) {
    const chosen = baseRefKindFrom(kind, { turnoverBranch: namedForKind });
    // The third kind is meaningful with NO branch name (it is found, not named), so it must be stored even then.
    if (baseRefKindFrom(undefined, { turnoverBranch: namedForKind }) !== chosen) row.baseRefKind = chosen;
    else delete row.baseRefKind;
  }
  return row;
}
