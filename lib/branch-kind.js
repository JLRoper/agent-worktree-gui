// WHAT KIND OF TREE A CUT MADE - the one fact a cut knows and a later run cannot reconstruct.
//
// THE MODEL, as the reader settled it on 2026-12-01 (docs/tree-kinds.md is the page):
//
//   every tree is cut from a NAMED parent and has EXACTLY ONE kind;
//   the kind is STATED on the SPAWN line (`KIND research|implementation|turnover`), never derived from the prose;
//
//   turnover        THE FEATURE CONTAINER. The tree standing ON a turnover branch (YYYYMMDD_HHMM_<TICKET>_<desc>),
//                   cut from the project's base under the project's turnover policy (lib/project-turnover.js). It is
//                   where one feature's work is collected - and a LONE TURNOVER is this same tree: a row whose work
//                   needs no children cuts the container itself and the worker works ON it. Children may be added at
//                   any time, so there is no one-off kind and no shape that forbids a later child.
//   research        a tree cut to answer a question. It is LOCAL ONLY: it never merges, never pushes and never opens
//                   a pull request. Its work is the answer, copied out of the tree and released.
//   implementation  a tree cut to change code. It is LOCAL ONLY too, but it LANDS: its work merges locally into the
//                   parent it was cut from.
//
// THE ROOT MAY BE RESEARCH OR TURNOVER, NEVER IMPLEMENTATION. That is the ONE shape a cut refuses; a stated
// implementation or research under ANY parent kind is legal and is never re-pointed at another branch. A parent's
// kind is a picture, not an answer: a child of a turnover tree is whatever its own line states.
//
// `planCut` therefore VALIDATES and never guesses. `inferKindFromBrief` survives only for the backfill of trees cut
// before the kind was stated (tools/backfill-branch-kinds.mjs): a heuristic has no place at a live cut. The one reading
// that inference still carries for a review brief is `reviewSignal` below, and it keeps its rank: a review is research
// whatever else the brief names, because the PR a review brief names is the OBJECT under review, not work to land.
//
// The kind is written BESIDE the parent, in the tree's own branch-parents.json entry (lib/jobs.js `rememberParent`),
// keyed by the tree's tag - one record, read by the same lookup that answers "what was this tree cut from".
import { BASE_BRANCHES, LOCAL_ONLY_TREE_KINDS } from "./push-permissions.js";
import { MAIN_NAMES, isMainName } from "./parents.js";
import { isTurnoverBranchName } from "./turnover-base.js";

// The three kinds, in the order the legend and the settings glossary explain them. Exported so the record, the row
// and the tests read ONE list.
export const BRANCH_KINDS = ["turnover", "research", "implementation"];

// THE THREE WORDS a SPAWN line may state, in the order the refusal sentence offers them. One list: the kind a cut
// accepts, the words the grammar teaches and the remedies a refusal names are the same three.
export const SPAWN_KINDS = ["research", "implementation", "turnover"];

// The kinds a CUT of a tree can be, kept for every caller that still separates a child from the container. A stated
// turnover is now a legal answer (item 5: a lone turnover IS the container), so this list is no longer a filter on
// `planCut`; it is the vocabulary the dialog's child options read.
export const CHILD_KINDS = ["research", "implementation"];

// What each kind is called, in the reader's words.
export const KIND_LABELS = {
  turnover: "turnover tree",
  research: "research tree",
  implementation: "implementation tree",
};

// One line per kind, for the cut dialog and a row's tooltip: what it means, not just its name.
export const KIND_NOTES = {
  turnover:
    "the feature container - the tree on a turnover branch; a lone turnover is this same tree, children are cut from it at any time, and it lands by pull request",
  research: "cut to answer a question - local only: it commits, is copied out and released, never merges and never pushes",
  implementation:
    "cut to change code - local only: it merges into the branch it was cut from, and never pushes without your per-tree grant",
};

// The letters the row draws in the Kind column. One letter per kind, read by public/render-projects.js from the
// row's `branchKindLabel`; the letter itself is a client concern, so it travels with the label map here.
export const KIND_MARKS = {
  turnover: "T",
  research: "R",
  implementation: "I",
};

// The forms each code word takes, so "implements", "fixed", "renaming", "built" and "testing" all read as the word.
// The list is deliberately explicit rather than a stem: a bare stem would make "addendum" an "add", "testament" a
// "test", and "Chang" a "change".
const CODE_WORDS = [
  "implement", "implements", "implemented", "implementing",
  "fix", "fixes", "fixed", "fixing",
  "add", "adds", "added", "adding",
  "change", "changes", "changed", "changing",
  "refactor", "refactors", "refactored", "refactoring",
  "patch", "patches", "patched", "patching",
  "rename", "renames", "renamed", "renaming",
  "upgrade", "upgrades", "upgraded", "upgrading",
  "wire", "wires", "wired", "wiring",
  "build", "builds", "built", "building",
  "test", "tests", "tested", "testing",
];
// A hyphen after the word means the word is half of a compound adjective ("built-in", "add-on", "fix-up"), not an
// order to build, add or fix. This matters more since a false implementation is refused at the root rather than cut:
// "Convert the built-in ladders" is research, and it must not be refused as landing work.
const CODE_WORD_RE = new RegExp(`\\b(?:${CODE_WORDS.join("|")})\\b(?!-)`, "i");

// THE LANDING VERBS. The reader settled the rule on 2026-11-28: any brief containing a landing verb - land, push, a
// PR, a merge, a version bump, a release - is a LANDING brief, whatever its first sentence says. A brief that opens
// with "row 402 is the complete brief" and only later says "push and open the PR" used to read as research, so the cut
// took the research shape and the implementation landed at the repo root. The verb list is explicit for the same
// reason CODE_WORDS is: a stem would make "pristine" a PR and "mergeable" a merge.
const LANDING_WORDS = [
  "land", "lands", "landed", "landing",
  "push", "pushes", "pushed", "pushing",
  "pr", "prs", "pull request", "pull requests",
  "merge", "merges", "merged", "merging",
  "ship", "ships", "shipped", "shipping",
  "release", "releases", "released", "releasing",
  "version bump", "bump", "bumps", "bumped", "bumping",
];
// A LANDING VERB THAT IS QUALIFYING THE MACHINERY IS A DESCRIPTION, NOT AN ORDER. "the push guard decided wrong"
// and "the merge status reads stale" name the panel's own parts; "push the branch", "merge it locally" and "open the
// PR" are the orders this rule is about. The word right after the verb decides: a machinery noun means the verb was
// describing that noun, and the search continues to the next occurrence.
const MACHINERY_NOUNS = new Set([
  "guard", "gate", "policy", "permission", "permissions", "route", "routes", "status", "state",
  "commit", "commits", "history", "control", "controls", "setting", "settings", "test", "tests",
  "code", "button", "card", "flow", "check", "rule", "rules", "registry", "list", "notes",
  // "a landing tree", "the landing branch": the panel's own objects, described rather than ordered.
  "tree", "trees", "branch", "branches",
]);
const LANDING_WORD_RE = new RegExp(`\\b(?:${LANDING_WORDS.map((w) => w.replace(/ /g, "\\s+")).join("|")})\\b`, "gi");

/** The landing verb a brief carries, lowercased, or "" when it carries none. Exported so a record can say WHY. */
export function landingSignal(text) {
  const said = String(text ?? "");
  const re = new RegExp(LANDING_WORD_RE.source, "gi");
  let found;
  while ((found = re.exec(said))) {
    const after = said.slice(found.index + found[0].length).match(/^\s+([A-Za-z][A-Za-z-]*)/);
    if (after && MACHINERY_NOUNS.has(after[1].toLowerCase())) continue;
    return found[0].toLowerCase().replace(/\s+/g, " ");
  }
  return "";
}

// THE REVIEW VERBS, and they outrank every landing verb. The reader settled the rule on 2026-12-02: a code review is
// research, always - the PR, the merge, the push or the version bump a review brief names is the OBJECT being
// reviewed, not work to land, so "Review IT/sales-web PR 3" used to read as implementation only because "pr" sits in
// LANDING_WORDS. This list is explicit for the same reason the other two are: a stem would make "reviewer" a review
// and "preview" a review.
const REVIEW_WORDS = [
  "review", "reviews", "reviewed", "reviewing",
  "audit", "audits", "audited", "auditing",
  "inspect", "inspects", "inspected", "inspecting",
  "critique",
  "read-only",
];
const REVIEW_WORD_RE = new RegExp(`\\b(?:${REVIEW_WORDS.join("|")})\\b`, "i");

/** The review verb a brief carries, lowercased, or "" when it carries none. Exported so a record can say WHY. */
export function reviewSignal(text) {
  const found = String(text ?? "").match(REVIEW_WORD_RE);
  return found ? found[0].toLowerCase() : "";
}

// A file path with an extension, and the extensions this fleet's briefs actually name. A bare `x.y` is not enough:
// "e.g", "i.e" and a version number all look like one, and a brief that says "v1.2" is not a code brief. The path
// may carry separators, and the extension is matched case-insensitively.
const FILE_EXTENSIONS = [
  "js", "mjs", "cjs", "ts", "tsx", "jsx", "json", "css", "html", "htm", "md", "py", "java", "kt", "vue", "sh",
  "bash", "yml", "yaml", "xml", "txt", "sql", "gradle", "properties", "toml", "ini", "cfg", "conf", "go", "rs",
  "rb", "php", "cs", "scala", "drawio", "svg", "png", "jpg", "jpeg", "gif", "webp", "pdf", "docx", "xlsx",
];
const FILE_PATH_RE = new RegExp(`(?:[\\w.\\-]+[\\\\/])*[\\w.\\-]+\\.(?:${FILE_EXTENSIONS.join("|")})\\b`, "i");

// A commit: the word itself, or a short/long sha written beside it. The word alone is the signal the reader named;
// a bare hex string would catch a uuid fragment and turn a research brief into an implementation one.
const COMMIT_RE = /\bcommits?\b|\b[0-9a-f]{7,40}\b(?=[^\n]{0,40}\bcommit)/i;

// THE INFERENCE, pure and documented. Answers `implementation` when the brief NAMES CODE OR NAMES A LANDING - one of
// the verbs above, a landing verb, a file path with a known extension, or a commit - and `research` otherwise.
// "Research the seam" and "answer a question about the code" are research even though they mention code: the verb is
// what decides, and the file/commit/landing evidence is the other half of "this brief is about changing something that
// exists". A REVIEW verb wins over everything, landing verbs included: the PR, the merge, the push or the version bump
// a review brief names is the OBJECT under review, not work to land, so "Review IT/sales-web PR 3" is research.
// A landing verb then wins over the code words: the reader's rule is that a brief which says land, push, PR, merge or
// version bump is a LANDING brief whatever its first sentence says, because the opposite (a landing task read as
// research) is what put implementations at the repo root.
export function inferKindFromBrief(text) {
  const said = String(text ?? "");
  if (!said.trim()) return "research";
  if (reviewSignal(said)) return "research";
  if (landingSignal(said)) return "implementation";
  if (CODE_WORD_RE.test(said)) return "implementation";
  if (FILE_PATH_RE.test(said)) return "implementation";
  if (COMMIT_RE.test(said)) return "implementation";
  return "research";
}

const shortName = (name) =>
  String(name ?? "")
    .trim()
    .replace(/^refs\/heads\//, "");

// THE ROOT. The parent a cut names is the project's base when it IS the main branch or the remote-tracking branch of
// it: `main`, `master`/`trunk`/`develop`, and `origin/main`. A sha is never the root - it names no branch - and a
// branch such as `feature/main` is not either: only a remote name with ONE path segment is read as the remote form.
// Answers the main branch's own name (`main` for both `main` and `origin/main`), or "" when the parent is not the root.
// Exported because the SPAWN refusal, the parent record and lib/jobs.js all have to agree about what "at the root" is.
export function rootBranchName(parent, mainBranch = null) {
  const p = shortName(parent);
  if (!p) return "";
  const wanted = String(mainBranch ?? "").trim() || "main";
  if (p === wanted) return wanted;
  if (MAIN_NAMES.includes(p.toLowerCase())) return p.toLowerCase();
  const parts = p.split("/");
  if (parts.length === 2 && parts[1] === wanted) return wanted;
  return "";
}

// Is this branch a turnover branch? The shape is lib/turnover-base.js `isTurnoverBranchName`, the SAME predicate the
// turnover base-ref resolver offers candidates from - read from there rather than typed again, so a branch the cut
// would offer as a turnover parent is a branch this rule calls a turnover branch, and the two halves cannot drift.
// That predicate is deliberately a shade wider than the push gate's (it allows the camelCase slug a real turnover
// branch on this fleet carries); a main branch never matches its date pattern, and is excluded explicitly anyway:
// main is a base parent, never a turnover one.
export function isTurnoverBranch(name) {
  const branch = shortName(name);
  if (!branch) return false;
  if (BASE_BRANCHES.includes(branch.toLowerCase())) return false;
  return isTurnoverBranchName(branch);
}

// The kind a parent names BY ITSELF, or null when the parent alone names none. NO parent names a CHILD's kind: a
// turnover branch is the feature container (its children are research or implementation by their line), main is the
// project's base, and anything else is a parent tree whose children classify by their own line. `container` says the
// parent is a turnover branch, which is what the chart and the dialog show; it never becomes the child's kind.
export function branchKindFor({ parent = "", mainBranch = null } = {}) {
  const p = shortName(parent);
  if (!p) return { kind: null, container: false, localOnly: false, why: "no parent branch is named, so the line's KIND decides" };
  if (isTurnoverBranch(p)) {
    return {
      kind: null,
      container: true,
      localOnly: false,
      why: `cut from ${p}, the feature's turnover branch - its children are research or implementation by their line, never turnover`,
    };
  }
  if (rootBranchName(p, mainBranch)) {
    return { kind: null, container: false, localOnly: false, why: `cut from ${p}, the project's main parent - the line's KIND decides research or turnover, never implementation` };
  }
  return { kind: null, container: false, localOnly: false, why: `${p} is another tree's branch - the child classifies by its own KIND` };
}

// The two options a CHILD cut offers. Exactly two entries: a child is research or implementation, and a third
// ("turnover") would offer the reader a kind that cuts a container rather than a child. The SPAWN grammar is where
// all three words live, because a SPAWN may state turnover.
export function kindChoices() {
  return CHILD_KINDS.map((value) => ({ value, label: `${KIND_LABELS[value]} - ${KIND_NOTES[value]}` }));
}

// The parent options a cut dialog offers, in the order it draws them, with the one to preselect. PURE: the caller
// passes the row's branch, the project's main name and the feature's turnover branch (when it has one).
//
//   the row is on a turnover branch -> that branch, alone: the child belongs to the container.
//   the row is on main              -> the feature's turnover branch FIRST and preselected, main offered as the
//                                      top-level alternative (a research tree may stand beside main).
//   the row is on any other tree    -> that branch, alone: the cut is a nested child and classifies by its own brief.
export function cutParentChoices({ parent = "", mainBranch = null, turnoverBranch = "" } = {}) {
  const p = shortName(parent);
  const turn = shortName(turnoverBranch);
  if (!p) {
    return turn ? [{ branch: turn, role: "turnover", preselected: true, label: `${turn} - the feature's turnover branch` }] : [];
  }
  if (isTurnoverBranch(p) || (turn && p === turn)) {
    return [{ branch: p, role: "turnover", preselected: true, label: `${p} - the feature's turnover branch` }];
  }
  if (isMainName(p, mainBranch)) {
    const rows = [];
    if (turn && turn !== p) {
      rows.push({ branch: turn, role: "turnover", preselected: true, label: `${turn} - the feature's turnover branch` });
    }
    rows.push({ branch: p, role: "main", preselected: rows.length === 0, label: `${p} - top level, beside the project's main` });
    return rows;
  }
  return [{ branch: p, role: "nested", preselected: true, label: `${p} - this tree's own branch (a nested child)` }];
}

// One answer, from a card or a dialog body, reduced to a KIND or null. All THREE words are answers now: a stated
// turnover is the container's own cut (a lone turnover IS the container), so nothing is filtered out here.
export function kindFromAnswer(value) {
  const v = String(value ?? "")
    .trim()
    .toLowerCase();
  return SPAWN_KINDS.includes(v) ? v : null;
}

// ---- THE REFUSALS, worded once ---------------------------------------------------------------------------------
// A SPAWN line, a dialog body and a cut all refuse with these sentences, so a reader who sees two of them reads one
// rule. `remedy` is the one-line fix a card shows; `remedies` is the list a caller may draw as options.

export const KIND_MISSING_REMEDY = "write `KIND research`, `KIND implementation` or `KIND turnover` on the SPAWN line";

export function kindMissingRefusal() {
  return {
    code: "kind-missing",
    message:
      "the SPAWN states no KIND, so the panel cannot tell what kind of tree to cut - " +
      "every SPAWN carries `KIND research`, `KIND implementation` or `KIND turnover`",
    remedy: KIND_MISSING_REMEDY,
    remedies: SPAWN_KINDS.map((k) => `KIND ${k}`),
  };
}

export function kindUnknownRefusal(word) {
  const said = String(word ?? "").trim();
  return {
    code: "kind-unknown",
    message: `\`KIND ${said || "(nothing)"}\` is not a kind - the three words are research, implementation and turnover`,
    remedy: KIND_MISSING_REMEDY,
    remedies: SPAWN_KINDS.map((k) => `KIND ${k}`),
  };
}

// A CHILD CUT IS NEVER TURNOVER. The feature container is the one tree that records turnover, and its own cut
// (`planTurnoverContainer`) is the only writer of it; the ＋ press cuts a CHILD of a branch, so a body that states
// turnover is a contradiction, not an answer. Without this refusal the cut ran and `rememberParent` then refused the
// word - a tree that stood with NO kind and an answer that claimed one (measured on main: a turnover body answered
// 200 with `kind: "turnover"` while the record it wrote carried none).
export function turnoverChildRefusal({ parent = "" } = {}) {
  const from = String(parent ?? "").trim();
  return {
    code: "turnover-child",
    message:
      `a child cut is research or implementation, never turnover${from ? ` - a tree cut from ${from} is a child` : ""}. ` +
      "turnover is the feature CONTAINER's own kind: cut it from the branch's chart row or with `SPAWN KIND turnover`, not from a child's ＋",
    remedy: "cut the child with `KIND research` or `KIND implementation`, or cut the container itself with `SPAWN KIND turnover`",
    remedies: ["KIND research", "KIND implementation"],
  };
}

// THE ONE SHAPE A CUT REFUSES. An implementation is landing work, and a tree that stands at the repository root has
// no branch to merge into; naming the root on the line does not give it one. The remedies are the two shapes that do
// land at the root: the container itself (`KIND turnover`), or a child of the feature's turnover branch.
export function implementationAtRootRefusal({ project = "", parent = "" } = {}) {
  const where = String(parent ?? "").trim() || "the repository root";
  const named = String(project ?? "").trim() || "this project";
  return {
    code: "implementation-at-root",
    message:
      `an implementation tree cannot stand at the repository root (${where}) - it is landing work, so it must be cut ` +
      `from the branch it merges into. Cut the feature container itself with \`KIND turnover\`, or name its turnover ` +
      `branch: \`SPAWN FROM <turnover branch> KIND implementation ${named}\``,
    remedy: `cut the container with \`KIND turnover\`, or name its turnover branch with \`SPAWN FROM <turnover branch> KIND implementation\``,
    remedies: ["KIND turnover", "SPAWN FROM <turnover branch> KIND implementation"],
  };
}

// THE CUT DECISION, and it only VALIDATES. A caller asks it with the parent the cut would branch from and the kind
// the line stated:
//
//   { cut: true,  ok: true,  kind, stated: true, root, localOnly, why }        a legal cut
//   { cut: false, ok: false, kind: null, refusal: { code, message, remedy } }   nothing is cut
//
// The three refusals are: no KIND stated, a word that is not one of the three, and an implementation at the root.
// Everything else is legal, including a stated implementation or research under any parent - the parent's kind is a
// picture, not an answer, and re-pointing a stated cut at another branch is the defect this model removes.
// `brief` is accepted and unused: it is kept in the signature so an older caller keeps compiling, and so the next
// reader can see that nothing here reads the prose.
export function planCut({ project = "", parent = "", mainBranch = null, kind = null, brief = "" } = {}) {
  void brief;
  const p = shortName(parent);
  const root = rootBranchName(p, mainBranch);
  const stated = kindFromAnswer(kind);
  const containerParent = Boolean(p) && isTurnoverBranch(p);
  const said = String(kind ?? "").trim();
  const refusal = !said ? kindMissingRefusal() : !stated ? kindUnknownRefusal(said) : stated === "implementation" && root ? implementationAtRootRefusal({ project, parent: p || root }) : null;
  if (refusal) {
    return { cut: false, ok: false, kind: null, stated: false, root: Boolean(root), containerParent, localOnly: false, why: refusal.message, refusal };
  }
  const where = !p
    ? "no parent branch is named"
    : containerParent
      ? `cut from ${p}, the feature's turnover branch`
      : root
        ? `cut from ${p}, the project's main parent`
        : `cut from ${p}`;
  return {
    cut: true,
    ok: true,
    kind: stated,
    stated: true,
    root: Boolean(root),
    containerParent,
    localOnly: LOCAL_ONLY_TREE_KINDS.includes(stated),
    why: `${where} - the line stated \`KIND ${stated}\``,
  };
}

// THE CONTAINER'S OWN CUT, and the only answer that records `turnover`. The tree stands ON a turnover branch the
// auto-cut has just made (or found) under the project's turnover policy; its parent is the project's base, and it is
// not a child of anything. Kept here beside `planCut` so the record's vocabulary has one home and no caller types the
// word "turnover" as a kind by hand.
export function planTurnoverContainer({ project = "", key = "", parent = "", mainBranch = null, branch = "" } = {}) {
  const p = shortName(parent);
  const named = shortName(branch);
  const where = p
    ? isMainName(p, mainBranch)
      ? `cut from ${p}, the project's base`
      : `cut from ${p}`
    : "";
  return {
    cut: true,
    kind: "turnover",
    localOnly: false,
    container: true,
    why:
      `the feature container itself${named ? ` (${named})` : ""}${where ? `, ${where}` : ""}` +
      `${key ? ` under key ${key}` : ""} - turnover is the kind the turnover branch's own tree records, never a child's`,
    stated: false,
    key: key || null,
  };
}
