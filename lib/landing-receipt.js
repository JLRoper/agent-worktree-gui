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
//      cheap git reads: the PR reads MERGED, every touched file's blob on origin/main is identical to the TESTED
//      commit's, and the touched pages are judged by tools/report-landing-version.mjs. The pre-flight's counts are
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
// claim, and a row with nothing to claim makes none. `reviewPr`, `selfLanded.pr` and a literal `PR #<n>` in the row's
// prose are the three shapes a row names one in; a bare `#1576` is NOT read as a PR, because on this board it is a
// queue row.
//
// WHERE THE RECEIPT LIVES: `<stateDir>/landing-receipts/pr-<n>.json`. The state directory is the one the panel
// already reads its queue and job store from (`lib/paths.js` `statePaths(..).stateDir`), so the panel can read a
// receipt without a second convention, and lib/assistant/queue-ops.js finds it through `path.dirname(this.file)`.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const RECEIPT_SCHEMA = "landing-receipt/1";
export const RECEIPT_DIR = "landing-receipts";

/** The folder receipts live in, under the panel's state directory. */
export function receiptsDirOf(stateDir) {
  const root = String(stateDir || "").trim();
  return root ? path.join(root, RECEIPT_DIR) : null;
}

/** One receipt's file: `<stateDir>/landing-receipts/pr-<n>.json`. */
export function receiptFile(stateDir, pr) {
  const dir = receiptsDirOf(stateDir);
  const n = Number(pr);
  if (!dir || !Number.isFinite(n) || n <= 0) return null;
  return path.join(dir, `pr-${Math.trunc(n)}.json`);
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
  const file = receiptFile(stateDir, receipt && receipt.pr);
  if (!file) return { ok: false, error: "a receipt needs a state directory and a positive pull request number" };
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
    renameSync(tmp, file);
    return { ok: true, path: file };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/** The receipt for one PR, or null: absent, unreadable and half-written all read as "no receipt". */
export function readReceipt(stateDir, pr) {
  const file = receiptFile(stateDir, pr);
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

/** Every receipt the state directory holds, oldest first. A file that cannot be read is skipped, not guessed at. */
export function readReceipts(stateDir) {
  const dir = receiptsDirOf(stateDir);
  if (!dir || !existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    if (!/^pr-\d+\.json$/.test(name)) continue;
    try {
      const doc = JSON.parse(readFileSync(path.join(dir, name), "utf8"));
      if (doc && typeof doc === "object" && Number(doc.pr) > 0) out.push(doc);
    } catch {
      /* a receipt that cannot be read is not evidence; it is skipped, and the row it was for reads as unproved */
    }
  }
  return out.sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
}

// `PR #1644`, `PR 1644`, `pr#1644`: the shape a row's own prose says a pull request in. A bare `#1644` is NOT this
// shape, and that is deliberate - on this board a bare number names a queue row at least as often as a PR.
const PR_IN_PROSE = /\bPR\s*#?\s*(\d{1,7})\b/i;

/**
 * The pull request a row names, or null. Three shapes, in the order a row is most likely to be trusted: the reviewed
 * PR the settle watches (`<owner>/<repo>#<n>`), the panel's own record that the row landed itself (`selfLanded.pr`),
 * and a literal `PR #<n>` in the row's reason, detail or title.
 * @returns {{pr: number, from: string, ref: string|null}|null}
 */
export function namedPr(row) {
  const t = row && typeof row === "object" ? row : null;
  if (!t) return null;
  const reviewed = String(t.reviewPr || "").trim();
  const hash = /#(\d+)\s*$/.exec(reviewed);
  if (hash) return { pr: Number(hash[1]), from: "reviewPr", ref: reviewed };
  const landed = Number(t.selfLanded && t.selfLanded.pr);
  if (Number.isFinite(landed) && landed > 0) return { pr: Math.trunc(landed), from: "selfLanded", ref: null };
  for (const field of ["reason", "detail", "title"]) {
    const hit = PR_IN_PROSE.exec(String(t[field] || ""));
    if (hit) return { pr: Number(hit[1]), from: field, ref: null };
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

/**
 * THE DONE THIS DOOR REFUSES: a row that names a pull request, closed by anyone but the reader, without a green
 * receipt for that PR. Pure, so the decision is pinned by a test without a panel.
 *
 * @param {{row: object, by: string, receipts: object[]}} facts
 * @returns {{ok: false, error: string}|null} null means the done may be written
 */
export function doneReceiptRefusal({ row = null, by = "reader", receipts = [] } = {}) {
  if (!row || String(by || "").trim() === "reader") return null;
  const named = namedPr(row);
  const list = Array.isArray(receipts) ? receipts.filter((r) => r && typeof r === "object") : [];
  const forRow = list.filter((r) => Number(r.row) === Number(row.id) && Number(row.id) > 0);
  if (!named && !forRow.length) return null; // a row that names no pull request is unaffected
  const pr = named ? named.pr : Number(forRow.at(-1).pr);
  const forPr = list.filter((r) => Number(r.pr) === pr);
  if (!forPr.length) {
    return {
      ok: false,
      error:
        `#${row.id} names PR #${pr} (${named ? named.from : "an earlier receipt"}) and there is no landing receipt for it - ` +
        `a done on a merged pull request is a claim about origin/main, and nothing has checked it. ` +
        `Run ${verifyCommand(pr)} and close the row again`,
    };
  }
  // A GREEN PRE-FLIGHT IS NOT A LANDING PROVED. The pre-flight is the one test run, on the throwaway rebase; the
  // landing is proved by the cheap post-merge read that follows it (merge commit read back, every touched blob
  // compared with the tested commit, the pages judged). It costs seconds and reuses the pre-flight's counts, so
  // there is no reason to accept the phase before it - and accepting it would be the same hole in a new place.
  const post = forPr.filter((r) => r.merge_commit).at(-1) || null;
  const judged = post || forPr.at(-1);
  if (!isGreen(judged)) {
    return {
      ok: false,
      error:
        `#${row.id} names PR #${pr}, and its landing receipt is RED: ${redOf(judged)}. ` +
        `A red receipt is a red landing even though the merge succeeded, so this row cannot close - ` +
        `run ${verifyCommand(pr)} after the fix and the row closes on a green one`,
    };
  }
  if (!post) {
    return {
      ok: false,
      error:
        `#${row.id} names PR #${pr}, and the receipt on disk is the PRE-MERGE run only (tested ${String(judged.tested_sha || "").slice(0, 7) || "unknown"}, ` +
        `no merge commit) - the content was proved, the landing was not. Run ${verifyCommand(pr)}: it reads the merge back, ` +
        `compares every touched blob with the tested commit and judges the touched pages, and it reuses the pre-flight's ` +
        `test counts unless main moved underneath`,
    };
  }
  return null;
}
