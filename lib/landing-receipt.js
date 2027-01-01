// lib/landing-receipt.js - THE RECEIPT A LANDING OWES, AND THE DONE THAT REFUSES WITHOUT ONE.
//
// WHY THIS FILE EXISTS (queue row 1576). A landing's green used to be the worker's own report, and every one of the
// four failures this row was filed over is the same shape: a claim that a second run at origin/main would have
// contradicted.
//
//   - a new test landed red on main: fifteen board-text drops for sixteen stamp writes. The suite was green in the
//     worker's tree and red on the commit main carried.
//   - a brief named a test file that does not exist, and the row was closed on the claim that it passed.
//   - a watchdog script passed a live panel and failed a dead one with the SAME parameter error, so it could not
//     tell them apart.
//   - three report pages cite a version they did not land as.
//
// Every one was caught by a SECOND run at main in the primary checkout, done by hand sixteen times in one day. The
// receipt is that hand-run, written down: tools/verify-landing.mjs re-reads the merged PR, compares every touched
// file's blob against origin/main, runs the touched test files in a clean worktree of main, and re-uses
// tools/report-landing-version.mjs for the pages. It writes one JSON receipt per PR under the panel's state
// directory, and THIS file is what reads that receipt back when a row is closed.
//
// THE TWO HALVES, AND WHY THEY ARE APART.
//
//   1. The RECEIPT (tools/verify-landing.mjs) REPORTS, in two phases. The PRE-FLIGHT is the one test run: the branch
//      is rebased onto current origin/main in a throwaway worktree (never pushed, removed at the end) and every
//      touched test file is run there whole, because that content is what main will contain. The POST-MERGE proof is
//      cheap git reads: the PR reads MERGED, every touched file's blob at the MERGE COMMIT is identical to the TESTED
//      commit's (the files the landing writes itself are excluded by name, see `LANDING_OWNED_PATHS` below), and the
//      touched pages are judged by tools/report-landing-version.mjs. The pre-flight's counts are
//      reused unless the merge does not carry the tested tree (main moved), which is the only re-run. It never fails
//      a landing: the merge cannot be undone, so a red receipt is a report, not an exit code.
//   2. The QUEUE REFUSES. `state: "done"` on a row that names a pull request is a claim about origin/main, and the
//      door in lib/assistant/queue-ops.js will not write it without a GREEN POST-MERGE receipt for that PR. A red
//      receipt is a red landing even though the merge succeeded, and the sentence names the file or the test and the
//      command. A green pre-flight alone is refused: it proves the content, not the landing.
//
// THE ONE EXCEPTION IS THE READER. A write that names the reader (`by: "reader"`) is never blocked: the board is the
// reader's, and a person closing their own row is a decision, not a claim about a test run. Fail closed everywhere
// else - a row that names a PR and has no receipt at all is refused, because "nobody checked" is not green.
//
// A ROW THAT NAMES NO PR IS UNTOUCHED, which is what keeps a research row closing normally: the rule is about a
// claim, and a row with nothing to claim makes none. Three shapes a row NAMES THE PR IT LANDED in, and only evidence:
// `reviewPr` (`<owner>/<repo>#<n>`), `selfLanded.pr` (the panel's own record that the row's PR landed while the run was
// still going), and a landing receipt whose `row` is this row's id (the record a `--row` verification writes).
//
// THE FOURTH SHAPE IS NOT A PULL REQUEST AT ALL (queue row 1775). A row whose deliverable is a live INSTANCE - five
// workflow rows on the DEV n8n instance, an object on a cluster, a table in a database - lands nothing in a repository,
// so all three shapes above are ones it can never have and its done was refused forever while the work was finished.
// It closes on a NAMED, RE-CHECKABLE INSTANCE READ-BACK instead: the system, the objects touched with their version or
// signature, the moment of measurement and the command that reproduces it, recorded on the row so a later reader can
// RUN it rather than trust it. The shape is accepted only where the row itself says `deliverable: "instance"`; a
// repository row that carries one is refused, and a repository row with no PR is refused in exactly the words it was.
//
// A PR NUMBER IN THE ROW'S PROSE IS NOT ONE OF THEM, AND THE PROSE IS READ ONLY AS A LAST RESORT (queue rows 1735 and
// 1749). Row 1718's DETAIL quotes PR #37 as the EVIDENCE OF A DEFECT - an open run-branch PR - and the gate used to
// take the first `PR #<n>` it could find in the prose, so the row was refused every time for a missing receipt for #37
// while its own PR 86 was MERGED with a green receipt on disk. A brief cites PR numbers for every reason there is, and
// the gate cannot tell a landing from a citation, so NO NUMBER IN PROSE IS EVER JUDGED: no receipt is looked up for it
// and no command is handed back for it.
//
// The prose is still read, but only for a row that has NOTHING ELSE: no `reviewPr`, no `selfLanded.pr`, and no landing
// receipt written for its id. Such a row is refused - a close that claims work and records no landing is the claim the
// receipt exists to test - and the sentence names the MISSING LANDING EVIDENCE (the three facts above) rather than the
// quoted number (queue row 1749, measured on row 1735: its detail quotes PR 86 as the case it documents, and the
// refusal used to read "names PR #86, and its landing receipt is RED" because a same-numbered PR in the row's own
// repository had a red receipt on disk). The remedy is the field, and it is a fix the author can make:
// `POST /api/assistant/queue {action:"edit", id, reviewPr}` (a `<owner>/<repo>#<n>` ref, a bare number, or a PR URL),
// or a receipt written with `verify:landing --row <id>`. A row that quotes no PR at all closes untouched, which is what
// keeps a research row closing normally: the rule is about a claim, and a row with nothing to claim makes none.
//
// A ROW WHOSE PR WAS SUPERSEDED (queue row 1779). A branch that cannot be re-aligned is sometimes rebuilt and opened
// as a second PR, and the first is closed unmerged - and a closed PR can never carry a post-merge receipt, so without
// a second number the row would be unclosable forever. The row's `supersededBy` names the PR that DID carry the work;
// it is judged by the same receipt rule as the row's own PR (same repository, green, post-merge), and a done written
// through it records both numbers in the row's note. It is not a way past the guard: a row with no landing behind it
// is refused whether it names one PR or two.
//
// WHERE THE RECEIPT LIVES: `<stateDir>/landing-receipts/pr-<n>-<owner>-<repo>.json`, and `pr-<n>.json` for a run
// whose repository could not be read (queue row 1563). A PR NUMBER IS NOT AN IDENTITY: `pr-79.json` was written by
// IA/ai-pipeline-gui and could be read back as IA/ai-development-factory's PR 79, so a green in one repository could
// cover a red in another. The key is the repository the receipt names AND the number; the repository is read from
// the record's own `repo` field, else from its `url` (git.sefl.com's
// `.../projects/IA/repos/ai-pipeline-gui/pull-requests/79`, GitHub's `.../owner/repo/pull/79`), which is why every
// receipt written before this change still reads: they all carry a url. A receipt whose repository can be read from
// neither field is UNKEYED - readable when the caller names no repository, and never accepted as evidence for a
// named one. The state directory is the one the panel already reads its queue and job store from
// (`lib/paths.js` `statePaths(..).stateDir`), so the panel can read a receipt without a second convention, and
// lib/assistant/queue-ops.js finds it through `path.dirname(this.file)`.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";

export const RECEIPT_SCHEMA = "landing-receipt/2";
export const RECEIPT_DIR = "landing-receipts";

// THE PATHS A LANDING WRITES ITSELF, AND WHY A RECEIPT MAY NOT COMPARE THEM (queue row 1573).
//
// Two of the files in a landing are the LANDING's own content, not the branch's: CHANGELOG.md is rendered from the
// commits between consecutive release tags in a docs commit of its own after every merge, and package.json's version
// line is written at the merged tip from the merged history by the version step (tools/land-version.mjs). Neither is
// carried by the pull request, so the byte a branch carries for those two paths can never be expected to survive to
// the merge - and a byte-for-byte compare that treats them as content reddens a landing that lost nothing.
//
// MEASURED, and it is why this list exists. PR #1669's post-merge receipt read red on exactly one file, CHANGELOG.md
// (blob 2e3913d at the branch tip against f796ee2 at the merge commit), while the other eight touched files matched
// byte for byte - and a red receipt holds the row's done open, so row 1570 sat open on a deliverable that was provably
// on main (3.60.0 at f2383294, tag v3.60.0, CHANGELOG line 30 naming row 1563).
//
// ONE SPELLING, TWO GATES. tools/land-pr.mjs already makes this decision for the landing's own tree proof
// (`LANDING_OWNED_DELTA`) and both gates read the list from HERE: a path cannot be tolerated by the lander and red by
// its receipt, or the other way round. The receipt does not silently skip them - it writes each one into its
// `excluded` array with this reason and the two blobs it did not compare, so a reader sees what was left out.
export const LANDING_OWNED_PATHS = [
  {
    path: "CHANGELOG.md",
    why: "the lander renders the changelog as its own docs commit after every merge, from the merged history - a branch's copy is never the copy main keeps",
  },
  {
    path: "package.json",
    why: "the lander writes the version line at the merged tip from the merged history (tools/land-version.mjs), so the byte a branch carries is not the byte the merge keeps",
  },
];

/** The reason `rel` is a path the landing writes itself, or null when it is content a receipt has to compare. */
export function landingOwnedWhy(rel) {
  const at = String(rel || "").replace(/\\/g, "/").replace(/^\.\//, "");
  const hit = LANDING_OWNED_PATHS.find((owned) => owned.path === at);
  return hit ? hit.why : null;
}

/** The paths alone, in the order above: tools/land-pr.mjs's `LANDING_OWNED_DELTA` is this list, not a second copy. */
export const landingOwnedPaths = () => LANDING_OWNED_PATHS.map((owned) => owned.path);

/** The folder receipts live in, under the panel's state directory. */
export function receiptsDirOf(stateDir) {
  const root = String(stateDir || "").trim();
  return root ? path.join(root, RECEIPT_DIR) : null;
}

const OWNER_REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/** `owner/repo`, or null for anything that is not one. Never guesses: a name it cannot read is no name. */
export function normaliseRepoName(repo) {
  const raw = String(repo || "").trim().replace(/\\/g, "/").replace(/\/+$/, "").replace(/\.git$/i, "");
  if (!raw) return null;
  const hit = OWNER_REPO.exec(raw);
  return hit ? hit[0] : null;
}

/**
 * The `owner/repo` a remote URL or a pull-request URL names, or null. Four shapes matter, and each is read by its
 * own rule rather than by splitting on slashes: Bitbucket Server's `/projects/IA/repos/<slug>/pull-requests/<n>`,
 * GitHub's `github.com/<owner>/<repo>/pull/<n>`, an ssh/scp remote (`git@host:owner/repo.git`,
 * `ssh://git@git.sefl.com:7999/ia/ai-pipeline-gui.git`), and a web URL on any host. A local path is NOT a
 * repository name: the scp rule requires a host with a dot, so a drive-letter path and a local temporary path answer
 * null instead of inventing `dir/origin`.
 */
export function repoKeyOfUrl(url) {
  const raw = String(url || "").trim().replace(/\\/g, "/");
  if (!raw) return null;
  const bitbucket = /\/projects\/([^/]+)\/repos\/([^/]+)(?:\/|$)/i.exec(raw);
  if (bitbucket) return `${bitbucket[1]}/${bitbucket[2]}`;
  const github = /^(?:https?:\/\/|ssh:\/\/)?(?:[^/@]+@)?github\.com[:/]+([^/]+)\/([^/]+)/i.exec(raw);
  if (github) return `${github[1]}/${String(github[2]).replace(/\.git$/i, "")}`;
  const hostPath = /^(?:ssh:\/\/)?(?:[^/@]+@)?([^/:]+\.[^/:]+?)(?::\d+)?[:/]+([^/]+)\/([^/]+?)(?:\.git)?$/i.exec(raw);
  if (hostPath) return `${hostPath[2]}/${hostPath[3]}`;
  return null;
}

/** The `owner/repo` a receipt names: its own `repo` field, else the repository in its `url`. */
export function receiptRepoOf(receipt) {
  const doc = receipt && typeof receipt === "object" ? receipt : {};
  return normaliseRepoName(doc.repo) || repoKeyOfUrl(doc.url) || null;
}

/**
 * A PULL REQUEST A CALLER NAMED, in any of the three spellings a person or a worker actually sends (queue row 1749):
 * the panel's own ref `<owner>/<repo>#<n>`, a bare number (`1835`, or `#1835`), and the PR's own URL - GitHub's
 * `/pull/<n>` and Bitbucket Server's `/projects/<owner>/repos/<repo>/pull-requests/<n>` both read.
 *
 * WHY IT EXISTS: `reviewPr` is the field a row records its landing in, and the edit door normalised it through a
 * reader that accepted ONLY the ref, so `reviewPr: 1835` answered ok and wrote `null` - the escape hatch the gate's
 * refusal hands the author could not be used (queue row 1749, measured: the row still read `reviewPr None`). The bare
 * number carries no repository, so `ref` is null for it and the CALLER supplies one from the row's own tree; a URL
 * carries both and answers a complete ref here. A value that is none of the three answers null, and the door refuses it
 * by name instead of writing nothing.
 * @returns {{ref: string|null, number: number, repo: string|null, from: "ref"|"number"|"url"}|null}
 */
export function prRefOf(value) {
  const said = String(value ?? "").trim();
  if (!said) return null;
  const direct = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#(\d{1,7})$/.exec(said);
  if (direct && Number(direct[3]) > 0) {
    const [owner, repo, n] = [direct[1], direct[2], direct[3]];
    return { ref: `${owner}/${repo}#${n}`, number: Number(n), repo: `${owner}/${repo}`, from: "ref" };
  }
  const bare = /^#?(\d{1,7})$/.exec(said);
  if (bare && Number(bare[1]) > 0) return { ref: null, number: Number(bare[1]), repo: null, from: "number" };
  // A URL is read by its own two facts: the repository (the same reader a receipt's url uses) and the number (the path
  // segment GitHub and Bitbucket Server spell it in). Anything else - a branch, a branch URL, a sentence - names no PR.
  const number = /\/(?:pull|pull-requests|pullrequest)\/(\d{1,7})(?:[/?#]|$)/i.exec(said);
  const repo = repoKeyOfUrl(said);
  if (number && repo && Number(number[1]) > 0) return { ref: `${repo}#${number[1]}`, number: Number(number[1]), repo, from: "url" };
  return null;
}

/** Two names for one repository, whatever their case: GitHub and Bitbucket both answer in either. */
export const sameRepo = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();

/** The `owner/repo` of a checkout's `origin`, read from git. Null when the tree, the remote or the URL answers none. */
export function repoKeyOfTree(tree) {
  const at = String(tree || "").trim();
  if (!at) return null;
  try {
    const url = execFileSync("git", ["-C", at, "config", "--get", "remote.origin.url"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    }).trim();
    return repoKeyOfUrl(url);
  } catch {
    return null;
  }
}

/**
 * One receipt's file: `<stateDir>/landing-receipts/pr-<n>-<owner>-<repo>.json`, or `pr-<n>.json` when no repository
 * is named. The slug is lowercased and stripped to `[a-z0-9._-]` so a Windows and a Linux read name one file.
 */
export function receiptFile(stateDir, pr, repo = null) {
  const dir = receiptsDirOf(stateDir);
  const n = Number(pr);
  if (!dir || !Number.isFinite(n) || n <= 0) return null;
  const name = normaliseRepoName(repo);
  if (!name) return path.join(dir, `pr-${Math.trunc(n)}.json`);
  const slug = name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-._]+|[-._]+$/g, "");
  return path.join(dir, slug ? `pr-${Math.trunc(n)}-${slug}.json` : `pr-${Math.trunc(n)}.json`);
}


/** The state directory the tools default to: WAG_STATE_DIR, else <WAG_HOME|~/.wag>/state. */
export function resolveStateDir({ env = process.env, home = os.homedir() } = {}) {
  const named = String(env.WAG_STATE_DIR || "").trim();
  if (named) return path.resolve(named);
  const wagHome = String(env.WAG_HOME || "").trim();
  return path.join(wagHome ? path.resolve(wagHome) : path.join(home, ".wag"), "state");
}

/**
 * Write one receipt, atomically (a reader must never see half a receipt: the queue door reads these while a
 * verifier may be writing one). Returns the path, or an error rather than throwing - a verification that could not
 * record itself is reported by the caller, never turned into a stack trace.
 */
export function writeReceipt(stateDir, receipt) {
  const file = receiptFile(stateDir, receipt && receipt.pr, receiptRepoOf(receipt));
  if (!file) return { ok: false, error: "a receipt needs a state directory and a positive pull request number" };
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
    renameSync(tmp, file);
    invalidateReceiptFile(file);
    return { ok: true, path: file };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/** Read one receipt file, judged by the number it must name. Absent, unreadable and half-written all read as none. */
function readOne(file, pr) {
  if (!file || !existsSync(file)) return null;
  try {
    const doc = JSON.parse(readFileSync(file, "utf8"));
    if (!doc || typeof doc !== "object") return null;
    if (Number(doc.pr) !== Number(pr)) return null;
    return doc;
  } catch {
    return null;
  }
}

/**
 * The receipt for one PR, or null. With a repository named, the keyed file is read first and the legacy
 * `pr-<n>.json` is accepted only when its own url names that same repository (or no repository at all, an old
 * fixture). A legacy receipt for ANOTHER repository is null: that is the collision this key exists to stop. With no
 * repository named, the legacy file answers, else the ONE keyed receipt for that number - several repositories'
 * receipts and no repository to choose between them is not an answer.
 */
export function readReceipt(stateDir, pr, repo = null) {
  const n = Number(pr);
  const wanted = normaliseRepoName(repo);
  if (wanted) {
    const keyed = readOne(receiptFile(stateDir, n, wanted), n);
    if (keyed) {
      const names = receiptRepoOf(keyed);
      if (!names || sameRepo(names, wanted)) return keyed;
    }
    const legacy = readOne(receiptFile(stateDir, n, null), n);
    if (legacy) {
      // THE LEGACY FILE IS ACCEPTED ONLY WHEN ITS OWN URL NAMES THIS REPOSITORY: an old receipt whose url says
      // IA/ai-pipeline-gui is readable for that repository and for no other, which is what keeps today's proved PRs
      // readable without reopening the collision. An UNKEYED receipt (no url, no repo) is not evidence for a named
      // repository at all - fail closed, and the remedy is to run the command with the repository named.
      const names = receiptRepoOf(legacy);
      if (names && sameRepo(names, wanted)) return legacy;
    }
    return null;
  }
  const legacy = readOne(receiptFile(stateDir, n, null), n);
  if (legacy) return legacy;
  const same = readReceipts(stateDir).filter((doc) => Number(doc.pr) === n);
  return same.length === 1 ? same[0] : null;
}

const RECEIPT_FILE_RE = /^pr-\d+(?:-[a-z0-9._-]+)?\.json$/i;
const RECEIPTS_CACHE_MAX_DIRS = 32;
// Map<dir, { files: Map<filePath, { mtimeMs: number, size: number, at: string, doc: object|null }>, sorted: Array<object>|null }>
const receiptsCache = new Map();

function getDirCache(dir) {
  let entry = receiptsCache.get(dir);
  if (entry) {
    receiptsCache.delete(dir);
    receiptsCache.set(dir, entry);
    return entry;
  }
  if (receiptsCache.size >= RECEIPTS_CACHE_MAX_DIRS) {
    receiptsCache.delete(receiptsCache.keys().next().value);
  }
  entry = { files: new Map(), sorted: null };
  receiptsCache.set(dir, entry);
  return entry;
}

function invalidateReceiptFile(file) {
  if (!file) return;
  const entry = receiptsCache.get(path.dirname(file));
  if (!entry) return;
  entry.files.delete(file);
  entry.sorted = null;
}

/**
 * Every receipt the state directory holds, oldest first: both the keyed name and the legacy `pr-<n>.json`. A file
 * that cannot be read is skipped, not guessed at. Parsed files are cached per path keyed on `{ mtimeMs, size }` and
 * pruned when removed from disk so repeated queue-close checks do not re-read and re-parse every unchanged receipt.
 */
export function readReceipts(stateDir) {
  const dir = receiptsDirOf(stateDir);
  if (!dir) return [];
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    receiptsCache.delete(dir);
    return [];
  }
  const entry = getDirCache(dir);
  const seen = new Set();
  let dirty = entry.sorted === null;
  for (const name of names) {
    if (!RECEIPT_FILE_RE.test(name)) continue;
    const file = path.join(dir, name);
    seen.add(file);
    let st;
    try {
      st = statSync(file);
    } catch {
      if (entry.files.delete(file)) dirty = true;
      continue;
    }
    const cached = entry.files.get(file);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) continue;
    let doc = null;
    let at = "";
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      if (parsed && typeof parsed === "object" && Number(parsed.pr) > 0) {
        doc = parsed;
        at = String(parsed.at || "");
      }
    } catch {
      /* a receipt that cannot be read is not evidence; it is skipped, and the row it was for reads as unproved */
    }
    entry.files.set(file, { mtimeMs: st.mtimeMs, size: st.size, at, doc });
    dirty = true;
  }
  for (const cachedFile of entry.files.keys()) {
    if (!seen.has(cachedFile)) {
      entry.files.delete(cachedFile);
      dirty = true;
    }
  }
  if (dirty) {
    const keyed = [];
    for (const item of entry.files.values()) {
      if (item.doc) keyed.push(item);
    }
    keyed.sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? -1 : 1));
    entry.sorted = keyed.map((item) => item.doc);
  }
  return entry.sorted.slice();
}

// THE SHAPE A ROW'S PROSE SPELLS A PULL REQUEST IN - `PR #1644`, `PR 1644`, `pr#1644` - read ONLY by `quotedPrOf`, and
// ONLY to build the last-resort refusal (queue rows 1735 and 1749). Nothing in this file judges a number it finds this
// way: no receipt is looked up for it, no command is handed back for it, and the sentence says so. A bare `#1644` is NOT
// this shape, and that is deliberate - on this board a bare number names a queue row at least as often as a PR.
const PR_IN_PROSE = /\bPR\s*#?\s*(\d{1,7})\b/i;

/**
 * THE PULL REQUEST A ROW ONLY QUOTES, or null - the LAST RESORT of the done gate, and the one thing it is used for is a
 * refusal that names the missing evidence (queue row 1749). `doneReceiptRefusal` calls this only when the row has no
 * `reviewPr`, no `selfLanded.pr` and no landing receipt written for its id, so a row that records its landing is never
 * judged by a number it merely cites.
 *
 * ORDER: detail first (where a brief puts its evidence), then reason, then title - the first field that quotes one.
 * @returns {{pr: number, field: string}|null}
 */
export function quotedPrOf(row) {
  const t = row && typeof row === "object" ? row : null;
  if (!t) return null;
  for (const field of ["detail", "reason", "title"]) {
    const hit = PR_IN_PROSE.exec(String(t[field] || ""));
    if (hit) return { pr: Number(hit[1]), field };
  }
  return null;
}

/**
 * THE PULL REQUEST A ROW LANDED, or null - and only EVIDENCE, never a number quoted in prose (queue row 1735).
 * Two shapes, in the order a row is most likely to be trusted: the reviewed PR the settle watches
 * (`<owner>/<repo>#<n>`, which also names the REPOSITORY the receipt must be for), and the panel's own record that the
 * row landed itself (`selfLanded.pr`, and `selfLanded.repo` when it carries one). A row's landing receipt, whose `row`
 * is this row's id, is the third shape and it answers in `doneReceiptRefusal`, where the receipts are in hand.
 *
 * A row whose DETAIL quotes `PR #37` as evidence of a defect is not a row that landed PR #37 - that was the defect
 * this rule ends, so prose is read by nothing here. The one place prose is read at all is `quotedPrOf`, and only to
 * refuse a row that records no landing with a sentence naming what is missing (queue row 1749).
 * @returns {{pr: number, from: string, ref: string|null, repo: string|null}|null}
 */
export function namedPr(row) {
  const t = row && typeof row === "object" ? row : null;
  if (!t) return null;
  const reviewed = String(t.reviewPr || "").trim();
  const hash = /#(\d+)\s*$/.exec(reviewed);
  if (hash) {
    const repo = normaliseRepoName(reviewed.slice(0, hash.index).replace(/[#\s]+$/, "")) || null;
    return { pr: Number(hash[1]), from: "reviewPr", ref: reviewed, repo };
  }
  const landed = Number(t.selfLanded && t.selfLanded.pr);
  if (Number.isFinite(landed) && landed > 0) {
    return { pr: Math.trunc(landed), from: "selfLanded", ref: null, repo: normaliseRepoName(t.selfLanded && t.selfLanded.repo) || null };
  }
  return null;
}

/** Is this receipt a LANDING PROVED? Only the one field, so a caller cannot talk itself into green. */
export const isGreen = (receipt) => Boolean(receipt) && receipt.ok === true;

/**
 * The first thing a red receipt is red about, as one sentence naming the file or the test. Null for a green receipt.
 * A receipt that is red for a reason this function cannot read still reads red, with a sentence saying only that.
 */
export function redOf(receipt) {
  if (!receipt || receipt.ok !== false) return null;
  const reds = Array.isArray(receipt.reds) ? receipt.reds.filter((r) => r && typeof r === "object") : [];
  const first = reds[0];
  if (!first) return "the receipt reads red and names no finding (an older shape, or a verifier that stopped early)";
  return String(first.message || `${first.path || "a touched file"} is red`) + (reds.length > 1 ? ` (and ${reds.length - 1} more)` : "");
}

/** The one command that produces the receipt a done needs. Printed by the refusal, so it is runnable as pasted. */
export const verifyCommand = (pr) => `npm run verify:landing -- ${Number(pr) > 0 ? Number(pr) : "<pr>"}`;

/** The repositories the receipts for one number name, sorted, for the sentence that says which ones there are. */
const reposOf = (receipts) => [...new Set(receipts.map(receiptRepoOf).filter(Boolean))].sort();

/** The keyed command, so a refusal that had to choose a repository hands back one that can be pasted. */
const keyedCommand = (pr, repo) => `${verifyCommand(pr)}${repo ? ` --repo-key ${repo}` : ""}`;

/**
 * THE PULL REQUEST A ROW WAS REBUILT BY (queue row 1779), or null.
 *
 * A landing branch that cannot be re-aligned is sometimes REBUILT from current main and opened as a second PR, and the
 * first is then closed unmerged. The row still names the closed PR in its prose, and a closed PR can never carry a
 * post-merge receipt - so without this field the row is unclosable forever. The number is the PR that DID carry the
 * work; it is authored data, written by the assistant or the worker that rebuilt the branch, and it is judged by the
 * SAME receipt rule as the row's own PR (see `doneReceiptRefusal`).
 */
export function supersededPrOf(row) {
  const t = row && typeof row === "object" ? row : null;
  if (!t) return null;
  const read = prRefOf(t.supersededBy);
  return read && read.number > 0 ? read.number : null;
}

/**
 * THE REPOSITORY THE ROW'S SUPERSEDING PR LIVES IN, read from the `<owner>/<repo>#<n>` spelling (queue row 1812), or
 * null for a bare number - which has to borrow the row's own repository.
 *
 * This is what makes the evidence self-contained: a row whose tree is gone, and which records no `repo` of its own,
 * still names enough for the gate to find the superseding PR's keyed receipt. A bare number is read as it always was
 * (the row's repository, else the ambiguity sentence), so no earlier row changes meaning.
 */
export function supersededRepoOf(row) {
  const t = row && typeof row === "object" ? row : null;
  if (!t) return null;
  const read = prRefOf(t.supersededBy);
  return (read && normaliseRepoName(read.repo)) || null;
}

// ---------- THE FOURTH SHAPE: A NAMED, RE-CHECKABLE INSTANCE READ-BACK (queue row 1775) ----------
//
// WHY A FOURTH SHAPE EXISTS AT ALL. The three shapes above ask one question three ways: WHICH PULL REQUEST carried
// this row's work, and is that merge proved at origin/main? A row that lands nothing in a repository can never answer
// it. Row 1741 is the measured case: its deliverable is five workflow rows imported onto the DEV n8n instance, its
// proof is a read-back of those rows from the instance, and its done was refused with "it records no reviewPr, no
// selfLanded.pr and no landing receipt written for row 1741" - three ways of naming a pull request for a row that has
// none, and never will. The row was finished and unclosable, which is the same as unfinished to every reader.
//
// WHAT THE FOURTH SHAPE IS. A NAMED, RE-CHECKABLE INSTANCE READ-BACK, recorded on the row: the SYSTEM the work landed
// in (a DEV n8n instance, a cluster, a database), the OBJECTS touched with each one's version or signature, the
// MOMENT of measurement, and the COMMAND or route that reproduces the read. The point is not to vouch for the claim;
// it is to hand a later reader the thing to RUN, so the row is closed on a read that can be repeated rather than on a
// sentence to be trusted. A read-back that names no command is not this shape: it is a claim with a timestamp.
//
// THE DECLARATION IS THE ROW'S OWN, AND IT IS A NAMED FIELD. The shape is accepted only where the row itself says its
// deliverable is an instance (`deliverable: "instance"`), never where the gate can be argued into inferring it. Two
// tempting inferences are refused on the evidence: `project` is not one, because row 1741's project is a repository
// (`n8n-workflow`) whose DEV instance is exactly what its row delivers; `kind` is not one, because the row's kind is
// its TREE (turnover here) and a turnover tree lands by pull request as it always did. So the model gains two fields,
// not one: `deliverable` says what the work is, and `instanceReadback` records how it was read. Keeping them apart is
// what makes the fourth fixture possible at all - a repository row that carries a read-back is a row the gate can
// SEE and refuse, rather than one whose field silently re-classified it into the shape it wanted.
//
// WHAT DOES NOT CHANGE. A repository row is judged exactly as it was: no `reviewPr`, no `selfLanded.pr` and no
// receipt stamped with its id is still refused for MISSING LANDING EVIDENCE, in the same words, and a `deliverable`
// it does not carry is the same absent field it always was. A row that declares an instance still has its pull
// request judged when it names one - a merge is a claim about origin/main whatever else the row delivers - so the
// merge-shaped close proves what it proved before the fourth shape existed.
export const DELIVERABLES = Object.freeze(["repo", "instance"]);

// THE FOUR FACTS, in the order a refusal names them.
export const READBACK_FACTS = Object.freeze(["system", "objects", "at", "command"]);

const readbackText = (value, max = 240) => {
  const said = String(value ?? "").trim().replace(/\s+/g, " ");
  return said ? said.slice(0, max) : null;
};

/**
 * What a row's work DELIVERS, as the row itself says it: `"instance"`, `"repo"`, or null when it says nothing.
 * Null is not a third kind - it is a row written before the field existed, and every such row is judged by the
 * repository rule exactly as it was.
 */
export function normDeliverable(raw) {
  const said = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-");
  if (!said) return null;
  if (said === "instance" || said === "instance-readback" || said === "readback" || said === "read-back") return "instance";
  if (said === "repo" || said === "repository" || said === "pull-request" || said === "pr") return "repo";
  return null;
}

/** What the row declares its work delivers, or null. */
export function deliverableOf(row) {
  const t = row && typeof row === "object" ? row : null;
  return t ? normDeliverable(t.deliverable) : null;
}

/** Does this row itself say its deliverable is an instance? The only door into the fourth shape. */
export const declaresInstanceDeliverable = (row) => deliverableOf(row) === "instance";

/** The moment a read-back was taken, as an ISO string, or null when the value is not a moment at all. */
function measuredAt(raw) {
  const said = String(raw ?? "").trim();
  if (!said) return null;
  const at = Date.parse(said);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

/**
 * The objects a read-back names, each as `{ref, version, signature}`. An entry that names no ref is dropped (there is
 * nothing to re-read), and one that names a ref but no version or signature is KEPT with both null - so the refusal
 * can name that object rather than say "objects" and leave the author guessing which one.
 */
function readbackObjects(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const entry of list) {
    const doc = entry && typeof entry === "object" && !Array.isArray(entry) ? entry : typeof entry === "string" ? { ref: entry } : null;
    if (!doc) continue;
    const ref = readbackText(doc.ref ?? doc.name ?? doc.id ?? doc.object ?? doc.key, 240);
    if (!ref) continue;
    out.push({
      ref,
      version: readbackText(doc.version ?? doc.updatedAt ?? doc.updated_at ?? doc.rev, 120),
      signature: readbackText(doc.signature ?? doc.sha ?? doc.hash ?? doc.etag, 200),
    });
  }
  return out;
}

/**
 * A read-back normalised to its four facts, or null when any one of them is absent. Four or none: a row that carries
 * three is a row that reads as having recorded nothing, which is why the EDIT DOOR refuses a partial one by name
 * instead of storing it.
 * @returns {{system: string, objects: {ref: string, version: string|null, signature: string|null}[], at: string, command: string}|null}
 */
export function normInstanceReadback(raw) {
  const doc = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  if (!doc) return null;
  const system = readbackText(doc.system ?? doc.instance ?? doc.place, 240);
  const objects = readbackObjects(doc.objects ?? doc.touched);
  const at = measuredAt(doc.at ?? doc.measuredAt ?? doc.measured_at);
  const command = readbackText(doc.command ?? doc.route ?? doc.reproduce, 800);
  if (!system || !objects.length || !at || !command) return null;
  if (objects.some((entry) => !entry.version && !entry.signature)) return null;
  return { system, objects, at, command };
}

/**
 * WHICH of the four facts a read-back is missing, in the order a refusal prints them. Empty for a complete one and
 * for an absent one (the caller says "records none" for that), so this answers "what is wrong with what it carries".
 */
export function readbackMissing(raw) {
  const doc = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const missing = [];
  if (!readbackText(doc.system ?? doc.instance ?? doc.place, 240)) {
    missing.push("the SYSTEM it was read from (system: the DEV n8n instance, the cluster or the database)");
  }
  const objects = readbackObjects(doc.objects ?? doc.touched);
  if (!objects.length) {
    missing.push('the OBJECTS touched (objects: at least one {"ref": "<name or id>", "version": "<version or updatedAt>"} or a signature)');
  } else {
    const unproved = objects.filter((entry) => !entry.version && !entry.signature).map((entry) => entry.ref);
    if (unproved.length) missing.push(`a VERSION OR SIGNATURE for ${unproved.map((ref) => `\`${ref}\``).join(", ")}`);
  }
  if (!measuredAt(doc.at ?? doc.measuredAt ?? doc.measured_at)) missing.push("the MOMENT of measurement (at: an ISO timestamp)");
  if (!readbackText(doc.command ?? doc.route ?? doc.reproduce, 800)) {
    missing.push("the COMMAND or route that reproduces the read (command)");
  }
  return missing;
}

/**
 * The read-back a row carries, and whether it carries one at all. `present` is what the anti-smuggling rule reads:
 * a field that exists and is not the empty string counts as an attempt at this shape even when it is unreadable,
 * because "I did not record a proof" and "I recorded something that is not one" are different answers.
 * @returns {{present: boolean, value: object|null, missing: string[]}}
 */
export function instanceReadbackOf(row) {
  const t = row && typeof row === "object" ? row : null;
  const raw = t ? t.instanceReadback : null;
  const present = raw !== null && raw !== undefined && !(typeof raw === "string" && !raw.trim());
  const value = present ? normInstanceReadback(raw) : null;
  return { present, value, missing: present && !value ? readbackMissing(raw) : [] };
}

/** The sentence a close records into the row when it lands on a read-back. Both edits are the proof, so both appear. */
export function instanceNote(readback) {
  const objects = Array.isArray(readback && readback.objects) ? readback.objects : [];
  const shown = objects
    .slice(0, 3)
    .map((entry) => `${entry.ref}${entry.version ? ` ${entry.version}` : entry.signature ? ` ${entry.signature}` : ""}`)
    .join(", ");
  const more = objects.length > 3 ? ` and ${objects.length - 3} more` : "";
  const command = String(readback.command || "").slice(0, 180);
  return (
    `instance read-back: ${readback.system} - ${objects.length} object${objects.length === 1 ? "" : "s"} read back ` +
    `(${shown}${more}), measured ${readback.at}, reproduced by: ${command}. ` +
    `The row closes on the instance, not on a pull request - re-run that command to check it.`
  );
}

/**
 * THE SENTENCE AN INSTANCE ROW IS REFUSED WITH when it carries no read-back, or one missing a fact. It names the shape
 * and the facts, in the same "is refused for MISSING LANDING EVIDENCE" words the repository refusal opens with - and
 * it hands back the write that settles it, as a body that can be pasted into the door.
 */
function instanceReadbackRefusal({ row, readback }) {
  const id = Number(row.id) || 0;
  const missing = readback.present ? readback.missing : [];
  const what = readback.present
    ? `the read-back it carries is incomplete: it names no ${missing.join(", and no ")}`
    : "it records none";
  return (
    `#${id} is refused for MISSING LANDING EVIDENCE: it declares its deliverable an instance (\`deliverable: "instance"\`), ` +
    `so it does not close on a pull request - it closes on a NAMED, RE-CHECKABLE INSTANCE READ-BACK, and ${what}. ` +
    `That read-back is four facts: the SYSTEM the work landed in, the OBJECTS touched with their version or signature, ` +
    `the MOMENT of measurement, and the COMMAND or route that reproduces the read. Record it: ` +
    `POST /api/assistant/queue {"action":"edit","id":${id},"instanceReadback":{"system":"<the DEV n8n instance, cluster or database>",` +
    `"objects":[{"ref":"<name or id>","version":"<its version, updatedAt or signature>"}],"at":"<ISO moment>","command":"<the command that reproduces it>"}} ` +
    `and close the row again`
  );
}

/**
 * THE SENTENCE A REPOSITORY ROW IS REFUSED WITH when the only landing it carries is an instance read-back. The shape
 * cannot travel between kinds: a read-back proves a live system, and a repository row's landing is a merge this gate
 * reads at origin/main. Refused here rather than ignored, because a close that quietly accepted it would be a merge
 * claim nobody checked - the hole the receipt exists to stop, wearing the new shape.
 */
function strayReadbackRefusal({ row, readback }) {
  const id = Number(row.id) || 0;
  const system = readback.value ? ` for ${readback.value.system}` : "";
  return (
    `#${id} is refused for MISSING LANDING EVIDENCE: it records an instance read-back${system}, but its deliverable is a ` +
    `repository - the row does not declare \`deliverable: "instance"\`, so that shape cannot close it. A read-back ` +
    `proves a live instance, and a repository row's landing is a merged PR read back at origin/main. Record the pull ` +
    `request this row landed: POST /api/assistant/queue {"action":"edit","id":${id},"reviewPr":"<owner>/<repo>#<n>"} ` +
    `accepts that ref, a bare number or the PR's URL and reports the value it stored; or write a receipt stamped with ` +
    `the row's id (npm run verify:landing -- <pr> --row ${id}). Then close the row again`
  );
}

/**
 * ONE PR's judgement, and the only place the receipt rules are written: the row's own PR and its `supersededBy` are
 * judged by the same three reads - a receipt for that number in that repository, GREEN, and carrying a merge commit -
 * so the superseded door cannot be a relaxation of the guard, only a second number it may be satisfied by.
 * @returns {{ok: true, receipt: object}|{ok: false, error: string, why: string}}
 */
function judgePr({ row, pr, from = "prose", receipts, repo = null }) {
  const wanted = normaliseRepoName(repo || null);
  const list = Array.isArray(receipts) ? receipts.filter((r) => r && typeof r === "object") : [];
  const scoped = wanted ? list.filter((r) => sameRepo(receiptRepoOf(r), wanted)) : list;
  const forPr = scoped.filter((r) => Number(r.pr) === Number(pr));
  const how = from === "supersededBy" ? " (supersededBy)" : "";
  // TWO RECEIPTS, ONE NUMBER, NO REPOSITORY NAMED: that is an ambiguity, and picking one is exactly the defect
  // (queue row 1563). The refusal names both repositories and the flag that settles it.
  const candidates = reposOf(forPr);
  if (!wanted && candidates.length > 1) {
    const why = `the receipts on disk cover two repositories - ${candidates.join(" and ")} - so no one of them can be read as covering this row`;
    return {
      ok: false,
      why,
      error:
        `#${row.id} names PR #${pr}${how}, and ${why}. ` +
        `Run ${verifyCommand(pr)} --repo-key <owner/repo> for the repository this row landed in, and close the row again`,
    };
  }
  if (!forPr.length) {
    // THE OTHER REPOSITORIES' RECEIPTS, NAMED. A row in IA/ai-development-factory must never be answered by
    // IA/ai-pipeline-gui's green for the same number, and a reader has to be told which repository holds one.
    const elsewhere = wanted ? reposOf(list.filter((r) => Number(r.pr) === pr)).filter((name) => !sameRepo(name, wanted)) : [];
    const where = elsewhere.length
      ? ` There ${elsewhere.length === 1 ? "is a receipt" : "are receipts"} for PR #${pr} in ${elsewhere.join(", ")}, not in ${wanted} - a receipt covers the repository it was written in, and nothing else.`
      : "";
    const amb = !wanted && reposOf(list.filter((r) => Number(r.pr) === pr)).length > 1
      ? ` PR #${pr} exists in ${reposOf(list.filter((r) => Number(r.pr) === pr)).join(" and ")}, and this row names no repository - run the command with --repo-key <owner/repo> for the one this row landed in.`
      : "";
    return {
      ok: false,
      why: `there is no landing receipt for it${wanted ? ` in ${wanted}` : ""}`,
      error:
        `#${row.id} names PR #${pr}${how} (${from}) and there is no landing receipt for it${wanted ? ` in ${wanted}` : ""} - ` +
        `a done on a merged pull request is a claim about origin/main, and nothing has checked it.${where}${amb} ` +
        `Run ${keyedCommand(pr, wanted)} and close the row again`,
    };
  }
  // A GREEN PRE-FLIGHT IS NOT A LANDING PROVED. The pre-flight is the one test run, on the throwaway rebase; the
  // landing is proved by the cheap post-merge read that follows it (merge commit read back, every touched blob
  // compared with the tested commit, the pages judged). It costs seconds and reuses the pre-flight's counts, so
  // there is no reason to accept the phase before it - and accepting it would be the same hole in a new place.
  const post = forPr.filter((r) => r.merge_commit).at(-1) || null;
  const judged = post || forPr.at(-1);
  if (!isGreen(judged)) {
    const why = `its landing receipt is RED: ${redOf(judged)}`;
    return {
      ok: false,
      why,
      error:
        `#${row.id} names PR #${pr}${how}, and ${why}. ` +
        `A red receipt is a red landing even though the merge succeeded, so this row cannot close - ` +
        `run ${keyedCommand(pr, wanted)} after the fix and the row closes on a green one`,
    };
  }
  if (!post) {
    const why =
      `the receipt on disk is the PRE-MERGE run only (tested ${String(judged.tested_sha || "").slice(0, 7) || "unknown"}, ` +
      `no merge commit)`;
    return {
      ok: false,
      why,
      error:
        `#${row.id} names PR #${pr}${how}, and ${why} - the content was proved, the landing was not. Run ${keyedCommand(pr, wanted)}: it reads the merge back, ` +
        `compares every touched blob with the tested commit and judges the touched pages, and it reuses the pre-flight's ` +
        `test counts unless main moved underneath`,
    };
  }
  return { ok: true, receipt: post };
}

/**
 * THE SENTENCE A LAST-RESORT CLOSE IS REFUSED WITH (queue row 1749): it names what is MISSING - the three records a
 * landing can be proved by - and says plainly that the quoted number is a citation the gate will not judge. Then it
 * hands back the two fixes the author can make, with placeholders rather than the quoted number, so nothing in the
 * sentence can be read as "PR #<quoted> is the landing this row owes".
 */
function lastResortRefusal({ row, quoted, repo = null }) {
  const id = Number(row.id) || 0;
  const where = repo ? ` in ${repo}` : "";
  return (
    `#${id} is refused for MISSING LANDING EVIDENCE: it records no reviewPr, no selfLanded.pr and no landing receipt ` +
    `written for row ${id}${where}. Its ${quoted.field} quotes PR #${quoted.pr}, and a number quoted in prose is a ` +
    `citation, not a landing - a brief cites pull requests for every reason there is, so this gate does not judge that ` +
    `number and no receipt for it can settle this row. Record the pull request this row landed: ` +
    `POST /api/assistant/queue {"action":"edit","id":${id},"reviewPr":"<owner>/<repo>#<n>"} accepts that ref, a bare ` +
    `number or the PR's URL and reports the value it stored; or write a receipt stamped with the row's id ` +
    `(npm run verify:landing -- <pr> --row ${id}). Then close the row again`
  );
}

/**
 * THE DONE THIS DOOR REFUSES: a row that names a pull request, closed by anyone but the reader, without a green
 * receipt for that PR IN THAT REPOSITORY. Pure, so the decision is pinned by a test without a panel.
 *
 * WHAT "NAMES" MEANS (queue row 1735): the PR a row LANDED, read from evidence only - `reviewPr`, `selfLanded.pr`, or a
 * receipt whose own `row` is this row's id. A PR number quoted in the row's reason, detail or title is NOT a name: row
 * 1718's detail quotes PR #37 as the evidence of a defect and the gate refused its done for a missing receipt for #37
 * while its own PR 86 was MERGED and green. The merge claim itself is unchanged - a row that does record a landed PR
 * still needs its green post-merge receipt.
 *
 * THE PROSE IS THE LAST RESORT (queue row 1749), and it only ever REFUSES. It is read for a row that has no `reviewPr`,
 * no `selfLanded.pr` and no receipt written for its id; such a row is refused for MISSING LANDING EVIDENCE, and the
 * sentence names the three records that are absent rather than the quoted number, which no receipt is looked up for.
 * A row that quotes no PR at all is untouched, so a research row closes exactly as it did.
 *
 * `repo` is the row's own repository (`owner/repo`), read by the caller from the row's tree; a row that names its
 * repository in `reviewPr`/`selfLanded` answers with that. A receipt for another repository's PR of the same number
 * is never accepted: that is the collision the keyed receipt exists to stop, and the refusal names both the
 * repository the row is in and the ones that do have a receipt.
 *
 * THE ROW'S OWN LANDING RECORD IS READ GREEN FIRST (queue row 1749). Several receipts can be stamped with one row id -
 * a red one for a number that can never be green again (a merge whose files were later deleted) and the green one that
 * really landed the work - and taking the newest record of any colour is how a red for a same-numbered PR elsewhere
 * blocked a row whose own landing was proved. A green post-merge receipt naming this row wins; the red is read only
 * when the row has no green record at all, and then it refuses with its own reason.
 *
 * THE SUPERSEDED SECOND NUMBER (queue row 1779), STATED AS A REF (queue row 1812). A row whose own PR was CLOSED
 * unmerged can never carry a post-merge receipt, so a `supersededBy` names the PR that was rebuilt and did land. The
 * row's own PR is tried first, exactly as before; when it is refused and `supersededBy` names a DIFFERENT number, that
 * number is judged by the same rules. A green post-merge receipt for it lets the done through and returns the note that
 * names BOTH numbers, so the record says the row was rebuilt and by which PR. A red or missing superseded receipt is
 * refused with that receipt's own reason. Nothing here helps a row that names NO landing at all: a row with neither a
 * PR nor a supersededBy is unaffected exactly as before, and a row whose only PR is closed and has no supersededBy is
 * still refused - that is the guard's whole value.
 *
 * THE SECOND NUMBER CARRIES ITS OWN REPOSITORY when it is written `<owner>/<repo>#<n>`: that is the evidence a row
 * with no tree, and no `repo` of its own, can still be judged by, and a ref the schema used to drop in silence closed
 * such a row with NO proof at all. A bare number is read exactly as it was - the row's repository, else the ambiguity
 * sentence - so no earlier row changes meaning.
 *
 * @param {{row: object, by: string, receipts: object[], repo?: string|null}} facts
 * @returns {{ok: false, error: string}|{ok: true, supersededBy: number, note: string}|null} null means the done may be
 *   written and there is nothing to record about how; the ok form means it may be written AND says what to note.
 */
export function doneReceiptRefusal({ row = null, by = "reader", receipts = [], repo = null } = {}) {
  if (!row || String(by || "").trim() === "reader") return null;
  // THE FOURTH SHAPE, FIRST (queue row 1775): a row whose own record says its deliverable is an instance closes on a
  // named, re-checkable read-back, and on nothing else. A pull request it ALSO names is judged by the ordinary rule
  // before the read-back is accepted - a merge is a claim about origin/main whatever else the row delivers, so the
  // merge-shaped close still proves exactly what it proved - and a row that declares an instance and records no
  // usable read-back is refused with a sentence naming the four facts it is missing.
  if (declaresInstanceDeliverable(row)) {
    const readback = instanceReadbackOf(row);
    const named = namedPr(row);
    if (named) {
      const verdict = judgePr({ row, pr: named.pr, from: named.from, receipts: Array.isArray(receipts) ? receipts : [], repo: named.repo || repo });
      if (!verdict.ok) return { ok: false, error: verdict.error };
    }
    if (readback.value) return { ok: true, instance: readback.value, note: instanceNote(readback.value) };
    return { ok: false, error: instanceReadbackRefusal({ row, readback }) };
  }
  const named = namedPr(row);
  const superseded = supersededPrOf(row);
  // THE ROW'S OWN REPOSITORY, in the order it is trusted (queue row 1812): the one its `reviewPr` ref names, then the
  // one the CUT recorded on the row, then the caller's read of its tree. The recorded one comes before the tree on
  // purpose - a settled or reaped tree cannot answer, and the panel knew the repository at the cut.
  const wanted = normaliseRepoName((named && named.repo) || row.repo || repo || null);
  // ...AND THE SUPERSEDING PR'S, when the row states it as a ref: that evidence carries its own repository, which is
  // what lets a row with no tree, and no repository of its own, still be judged by it.
  const supersededIn = supersededRepoOf(row) || wanted;
  const list = Array.isArray(receipts) ? receipts.filter((r) => r && typeof r === "object") : [];
  const scoped = wanted ? list.filter((r) => sameRepo(receiptRepoOf(r), wanted)) : list;
  const forRow = scoped.filter((r) => Number(r.row) === Number(row.id) && Number(row.id) > 0);
  // NOTHING RECORDED: the prose is read for the refusal only (queue row 1749). A row that quotes no PR is unaffected.
  if (!named && !superseded && !forRow.length) {
    const quoted = quotedPrOf(row);
    if (quoted) return { ok: false, error: lastResortRefusal({ row, quoted, repo: wanted }) };
    // AN INSTANCE READ-BACK ON A REPOSITORY ROW IS NOT EVIDENCE, AND IT IS NOT NOTHING EITHER (queue row 1775). A row
    // that does not declare its deliverable an instance is judged as a repository row, so a read-back it carries is the
    // one shape that cannot close it - and a silent close here is exactly the hole the receipt exists to stop. The
    // shape is refused rather than accepted, and the refusal hands back the write that DOES settle a repository row.
    const stray = instanceReadbackOf(row);
    if (stray.present) return { ok: false, error: strayReadbackRefusal({ row, readback: stray }) };
    return null;
  }
  // THE ROW'S OWN GREEN RECORD FIRST: a green post-merge receipt naming this row wins over a red one for a
  // same-numbered PR, and the red is read only when there is no green record at all (queue row 1749).
  const ownReceipt = forRow.filter((r) => isGreen(r) && r.merge_commit).at(-1) || forRow.at(-1) || null;
  const own = named ? named.pr : ownReceipt ? Number(ownReceipt.pr) : null;
  /**
   * The note a close owes when it lands through the superseding PR: BOTH numbers, the merge the green receipt was read
   * at, and the repository when the receipt names one. Written into the row's detail by the state door.
   */
  const noteFor = (receipt, sup) => {
    const sha = String(receipt.merge_commit || "").slice(0, 7);
    const where = receiptRepoOf(receipt);
    return {
      ok: true,
      supersededBy: sup,
      note:
        `rebuilt: the row ${own ? `named PR #${own}, which was superseded by PR #${sup}` : `names no PR of its own, and its work landed by PR #${sup}`}` +
        `${sha ? ` (merged at ${sha}${where ? ` in ${where}` : ""})` : ""}. ` +
        `The row closes on the superseding PR's green post-merge receipt - the named PR carries no landing of its own and ` +
        `a closed PR can never carry one.`,
    };
  };
  // NO OTHER PR NAMED, ONLY THE SUPERSEDING ONE: that number is the landing the row claims, so it is judged (and
  // refused) exactly as any other - a row that names a supersededBy and no landing behind it does not close.
  if (!own) {
    const only = judgePr({ row, pr: superseded, from: "supersededBy", receipts: list, repo: supersededIn });
    return only.ok ? noteFor(only.receipt, superseded) : { ok: false, error: only.error };
  }
  // THE ROW'S OWN PR FIRST, on exactly the rule it has always been judged by. A row that lands normally never sees
  // the superseded half of this function at all.
  const first = judgePr({ row, pr: own, from: named ? named.from : "an earlier receipt", receipts: list, repo: wanted || repo });
  if (first.ok) return null;
  if (!superseded || superseded === own) return { ok: false, error: first.error };
  const second = judgePr({ row, pr: superseded, from: "supersededBy", receipts: list, repo: supersededIn });
  if (!second.ok) {
    // BOTH NUMBERS IN THE SENTENCE, and the superseded receipt's own reason quoted: a row that was rebuilt twice and
    // landed by neither is not answered by a silent fallback to the first refusal.
    return {
      ok: false,
      error: `${first.error} The row's supersededBy names PR #${superseded} instead, and that landing is not proved either: ${second.error}`,
    };
  }
  return noteFor(second.receipt, superseded);
}

// ---------- THE LANDING LANE: ONE LANDING AT A TIME ON A REPOSITORY (queue row 1768) ----------
//
// WHY IT EXISTS, MEASURED ON THE NIGHT IT WAS FILED. A receipt rebases the branch onto origin/main and runs the
// touched test files there; that proof takes minutes. The lander then re-reads the base and merges only on the base
// the receipt proved. With several landings running at once, each one's merge is the next one's moved base: origin/main
// moved five times inside ONE run (five landings), every re-alignment cost a fresh receipt, and row 1742's landing paid
// for it in tag surgery and a hand-resolved package.json conflict - "worse than slow: it is wrong". The cost is not
// the receipt's git reads; it is the touched tests' own wall time, so narrowing the receipt further would stop proving
// the content. What removes the thrash without touching the proof is ordering: a landing holds one lane per
// repository from before it chooses its number until the merge, the tag and the render are done, and a second landing
// on the same repository waits instead of moving the base under the first.
//
// THE GUARANTEE IS UNCHANGED. The lane decides WHEN a landing runs; it never decides WHAT is proved. A base moved by
// anything else - a person's push, a landing on another clone that does not share this state directory - is still
// detected by the lander's own re-read and still costs the re-alignment and the fresh receipt it always did. The lane
// is a lease, not a promise that main holds still.
//
// WHERE THE LANE LIVES. Beside the receipts, under the state directory the panel already owns (`resolveStateDir`), so
// a lane survives a restart, is visible to anyone reading that directory, and needs no second convention: the panel's
// own state is the store. One file per repository key, created with `wx` so the creation itself is the lock - no
// read-check-write window to lose.
//
// A HOLDER THAT DIES IS NAMED AND BROKEN, NEVER WAITED OUT SILENTLY. Same host: the recorded pid is asked (kill 0).
// A pid that is gone means the holder died without releasing, and its lane is broken by name. A holder on another
// host cannot be asked, so its recorded heartbeat has to be older than LANE_STALE_MS - measured from the phase
// boundaries the lander stamps through `touch()` - before it is broken. A live holder is never broken, and a lane this
// process did not create is never released: `release()` reads the record back and removes it only when it names this
// process. That is what keeps a waiter's release from unlocking another landing's run.
export const LANE_SCHEMA = "landing-lane/1";
export const LANE_DIR = "landing-lanes";
// The longest a legitimately running landing can go without a heartbeat, with room: the receipt's own test budget is
// 2400 s and a single touched test file is bound at 1800 s, so a phase can outlast any shorter TTL by itself.
export const LANE_STALE_MS = 60 * 60 * 1000;
// How long a second landing waits before it refuses. Long enough for one heavy receipt plus the post-merge steps on a
// loaded host; bounded so a wedged holder is a refusal that names it rather than a run that hangs.
export const LANE_WAIT_MS = 30 * 60 * 1000;

const slugify = (text, max = 60) =>
  String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .slice(0, max)
    .replace(/[-._]+$/g, "") || "unnamed";

const hash8 = (text) => createHash("sha1").update(String(text)).digest("hex").slice(0, 8);

/** The origin URL a checkout carries, or "". A filesystem path is returned as it is: two clones of one origin name
 *  the same URL, which is what makes it a lane key for a fixture whose remote is a path. */
function originUrlOf(tree) {
  const at = String(tree || "").trim();
  if (!at) return "";
  try {
    return execFileSync("git", ["-C", at, "config", "--get", "remote.origin.url"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    }).trim();
  } catch {
    return "";
  }
}

/**
 * The one repository a lane serialises. A named repository (`owner/repo`) is the strongest key: it is the same from
 * every clone. A checkout whose origin names none (a fixture, a plain filesystem remote) is keyed by that URL, which
 * every clone of it shares; a checkout with no readable origin at all is keyed by its own real path. Never throws.
 */
export function laneKeyOf({ repo = null, tree = null } = {}) {
  const named = normaliseRepoName(repo);
  if (named) return slugify(named.toLowerCase());
  const remoteNamed = repoKeyOfTree(tree);
  if (remoteNamed) return slugify(remoteNamed.toLowerCase());
  const url = originUrlOf(tree);
  if (url) return `remote-${slugify(url, 48)}-${hash8(url)}`;
  const at = String(tree || "").trim();
  if (!at) return null;
  let real = at;
  try {
    real = realpathSync.native(at);
  } catch {
    /* a path that is not on disk keeps the spelling it was given */
  }
  return `tree-${slugify(real, 48)}-${hash8(real)}`;
}

/** One lane's file: `<stateDir>/landing-lanes/<key>.json`. Null when no directory or key can be named. */
export function laneFile(stateDir, key) {
  const root = String(stateDir || "").trim();
  const name = String(key || "").trim();
  return root && name ? path.join(root, LANE_DIR, `${name}.json`) : null;
}

/** The lane's record as it reads now, or null. A half-written or unreadable file reads as absent - the caller's
 *  stale judgement is what must not be made on a guess, so absence is reported rather than invented. */
export function readLandingLane(stateDir, key) {
  const file = laneFile(stateDir, key);
  if (!file || !existsSync(file)) return null;
  try {
    const doc = JSON.parse(readFileSync(file, "utf8"));
    return doc && typeof doc === "object" ? doc : null;
  } catch {
    return null;
  }
}

const laneSleep = (ms) => {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
  } catch {
    /* a host without SharedArrayBuffer gives up the pause, not the wait loop's bound */
  }
};

const pidAlive = (pid) => {
  const n = Number(pid);
  if (!Number.isFinite(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (e) {
    return String((e && e.code) || "") !== "ESRCH";
  }
};

const laneWords = (ms) => {
  const total = Math.max(0, Number(ms) || 0);
  if (total < 1000) return `${Math.round(total)} ms`;
  if (total < 60_000) return `${(total / 1000).toFixed(1)} s`;
  return `${Math.floor(total / 60_000)}m ${Math.round((total % 60_000) / 1000)}s`;
};

/**
 * Take the repository's landing lane, waiting for a live holder and breaking a dead one by name.
 *
 * Returns `{ ok, key, path, record, waited_ms, broke, release(), touch(phase) }` on success, or
 * `{ ok: false, error, key, held_by, waited_ms }` when the wait ran out or the lane could not be written at all. It
 * never throws: a state directory that cannot be written is a refusal with the reason, which is the fail-closed
 * direction for a lock.
 *
 * `onLine` receives the lines a reader needs: the acquisition, a wait naming the holder, a break naming what died, and
 * the release with its hold and wait. `now`, `host`, `pid`, `isAlive` and `sleep` are injectable so a test can drive
 * a clock and a dead pid without spawning anything.
 */
export function acquireLandingLane({
  stateDir = null,
  repo = null,
  tree = null,
  pr = null,
  row = null,
  base = null,
  waitMs = LANE_WAIT_MS,
  onLine = () => {},
  now = () => new Date(),
  host = os.hostname(),
  pid = process.pid,
  isAlive = pidAlive,
  sleep = laneSleep,
} = {}) {
  const key = laneKeyOf({ repo, tree });
  const file = laneFile(stateDir, key);
  if (!file) {
    return { ok: false, key, path: null, error: "the landing lane needs a state directory and a repository to name, and this run named none", waited_ms: 0, broke: [] };
  }
  try {
    mkdirSync(path.dirname(file), { recursive: true });
  } catch (e) {
    return { ok: false, key, path: file, error: `the landing lane could not be created under ${path.dirname(file)} - ${String((e && e.message) || e)}`, waited_ms: 0, broke: [] };
  }
  const startedAt = now().toISOString();
  const mine = () => ({
    schema: LANE_SCHEMA,
    key,
    repo: normaliseRepoName(repo) || (repo ? String(repo) : null),
    pr: Number(pr) > 0 ? Math.trunc(Number(pr)) : null,
    row: Number(row) > 0 ? Math.trunc(Number(row)) : null,
    base: base || null,
    pid,
    host,
    tree: tree ? String(tree) : null,
    phase: "acquiring",
    started_at: startedAt,
    at: startedAt,
  });
  const writeMine = (record) => {
    const tmp = `${file}.${pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    renameSync(tmp, file);
  };
  const create = () => {
    try {
      writeFileSync(file, `${JSON.stringify(mine(), null, 2)}\n`, { encoding: "utf8", flag: "wx" });
      return { ok: true };
    } catch (e) {
      if (String((e && e.code) || "") === "EEXIST") return { ok: false, exists: true };
      return { ok: false, error: `the landing lane ${file} could not be written - ${String((e && e.message) || e)}` };
    }
  };
  const whyStale = (holder) => {
    if (!holder || typeof holder !== "object") return "the record could not be read, so nothing can be shown to hold it";
    const at = Date.parse(String(holder.at || ""));
    const age = Number.isFinite(at) ? now().getTime() - at : null;
    const sameHost = String(holder.host || "") === String(host);
    if (sameHost && holder.pid && !isAlive(holder.pid)) return `pid ${holder.pid} on this host is gone`;
    if (age !== null && age > LANE_STALE_MS) return `its last heartbeat is ${laneWords(age)} old, past the ${laneWords(LANE_STALE_MS)} stale bound`;
    return null;
  };
  const holderWords = (holder) =>
    holder
      ? `PR #${holder.pr || "?"}${holder.row ? ` (row ${holder.row})` : ""}${holder.phase ? `, phase ${holder.phase}` : ""}, pid ${holder.pid || "?"} on ${holder.host || "?"}${holder.at ? ` since ${String(holder.at).replace("T", " ").slice(0, 19)}` : ""}`
      : "a holder whose record could not be read";
  const deadline = now().getTime() + Math.max(0, Number(waitMs) || 0);
  const broke = [];
  let waited = 0;
  let announced = false;
  for (;;) {
    const made = create();
    if (made.ok) {
      onLine(`landing-lane: acquired ${key} for PR #${pr || "?"}${row ? ` (row ${row})` : ""} - one landing at a time on this repository, held until this landing's merge, tag and render are done${waited ? `, after waiting ${laneWords(waited)}` : ""}`);
      let released = false;
      const handle = {
        ok: true,
        key,
        path: file,
        record: readLandingLane(stateDir, key),
        waited_ms: waited,
        broke,
        release() {
          if (released) return { ok: true, already: true };
          released = true;
          const current = readLandingLane(stateDir, key);
          const ours = current && Number(current.pid) === Number(pid) && String(current.host || "") === String(host) && String(current.started_at || "") === startedAt;
          if (!ours) return { ok: false, why: "the lane no longer names this run, so it was not released" };
          try {
            rmSync(file, { force: true });
          } catch (e) {
            return { ok: false, why: `the lane could not be removed - ${String((e && e.message) || e)}` };
          }
          onLine(`landing-lane: released ${key} after holding it ${laneWords(now().getTime() - Date.parse(startedAt))}${broke.length ? ` (broke ${broke.length} dead holder${broke.length === 1 ? "" : "s"} on the way)` : ""}`);
          return { ok: true };
        },
        touch(phase) {
          if (released) return false;
          try {
            const current = readLandingLane(stateDir, key);
            if (!current || Number(current.pid) !== Number(pid) || String(current.started_at || "") !== startedAt) return false;
            writeMine({ ...current, phase: String(phase || current.phase), at: now().toISOString() });
            return true;
          } catch {
            return false;
          }
        },
      };
      return handle;
    }
    if (made.error) return { ok: false, key, path: file, error: made.error, waited_ms: waited, broke };
    const holder = readLandingLane(stateDir, key);
    if (holder && Number(holder.pid) === Number(pid) && String(holder.host || "") === String(host)) {
      return {
        ok: false,
        key,
        path: file,
        error: `this process already holds the landing lane ${file}, so a second landing in it would deadlock itself - run one landing per process`,
        waited_ms: waited,
        broke,
        held_by: holder,
      };
    }
    // A RECORD THAT CANNOT BE READ IS NOT PROVED LIVE, and the file itself is evidence that something created it. The
    // stale test answers "the record could not be read", which breaks it - the alternative is a lane nobody can
    // explain and a landing nobody can run.
    const stale = whyStale(holder);
    if (stale) {
      const stamp = new Date(now().getTime()).toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
      const kept = `${file}.broken-${stamp}${broke.length ? `-${broke.length + 1}` : ""}`;
      try {
        renameSync(file, kept);
        broke.push({ holder: holder || null, why: stale, kept });
        onLine(`landing-lane: broke a dead holder of ${key} - ${holderWords(holder)}: ${stale}; its record is kept at ${kept}, and nothing it did is trusted`);
      } catch (e) {
        return {
          ok: false,
          key,
          path: file,
          error: `the landing lane ${file} is held by a dead run (${stale}) and could not be broken - ${String((e && e.message) || e)}`,
          waited_ms: waited,
          broke,
          held_by: holder,
        };
      }
      continue;
    }
    const remaining = deadline - now().getTime();
    if (remaining <= 0) {
      return {
        ok: false,
        key,
        path: file,
        error:
          `the landing lane for ${key} is held by ${holderWords(holder)} and this run waited ${laneWords(waited)} for it - ` +
          `nothing was merged. Run it again when that landing has finished, or pass --lane-wait <seconds> for a longer bounded wait; ` +
          `the lane is ${file}`,
        waited_ms: waited,
        broke,
        held_by: holder,
      };
    }
    if (!announced) {
      announced = true;
      onLine(`landing-lane: waiting for ${key} - ${holderWords(holder)} holds it; this run proves nothing and merges nothing until the lane is free (wait bounded at ${laneWords(waitMs)})`);
    }
    const step = Math.min(remaining, waited < 60_000 ? 2000 : 10_000);
    sleep(step);
    waited += step;
  }
}

