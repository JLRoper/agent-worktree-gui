#!/usr/bin/env node
// tools/verify-landing.mjs - THE SECOND RUN AT MAIN, AS A COMMAND, AT THE PRICE OF ONE TEST RUN.
//
// WHY THIS EXISTS (queue row 1576). A landing's green used to be the worker's own report. Four failures in one day
// were all the same shape - a claim a second run at origin/main contradicted - and every one was caught by hand:
//
//   - a new test landed red on main (fifteen board-text drops for sixteen stamp writes);
//   - a brief named a test file that does not exist, and the row was closed on the claim that it passed;
//   - a watchdog script passed a live panel and failed a dead one with the SAME parameter error, so it could not
//     tell them apart;
//   - three report pages cite a version they did not land as.
//
// THE COST MODEL, and the reader's objection that shaped it. The first draft of this tool ran the touched tests
// AFTER the merge, in a clean worktree of main - correct, and a SECOND run of tests a worker had already paid for,
// with the landing's runtime doubled. So the run happens ONCE, BEFORE the merge, on a THROWAWAY REBASE of the
// branch onto current origin/main: that content is exactly what main will contain, so a green there is a green at
// main, and the throwaway is never pushed and is discarded when the run ends. The SHA (and tree) that was tested is
// recorded. After the merge the proofs are CHEAP - the PR reads MERGED, every touched file's blob on origin/main is
// identical to the tested commit's, and a touched page declares the release that carries it - which is seconds of
// git reads, no test process at all. The touched tests are run again ONLY when the merge does not carry the tested
// tree (main moved underneath between the pre-flight and the merge), and the receipt says so.
//
// A REPEATED CHECK IS FREE: a receipt carries the tested tree and the blob of every touched test file, so a later run
// whose content matches reuses the counts instead of starting a process. `npm run verify:landing -- <pr>` twice in a
// row costs one test run and then nothing.
//
// WHAT IT PROVES, in the two phases:
//
//   BEFORE THE MERGE (`--pre`, or automatically when the PR is not MERGED yet)
//     (c) every touched test file passes ON THE THROWAWAY REBASE of the branch onto origin/main, run whole, one
//         bounded process per file, with the counts printed. A branch that does not rebase cleanly is RED and says
//         so: the content main would contain cannot be built, and land:pr's rebase merge would refuse it too.
//         A PR that touches NO test file cuts no worktree and runs nothing.
//
//   AFTER THE MERGE (default when the PR reads MERGED)
//     (a) the pull request reads MERGED and names its merge commit;
//     (b) every touched file's blob on origin/main is identical to the blob at the TESTED commit (the throwaway
//         rebase), compared as blob shas - `git rev-parse <ref>:<path>` - never as a diff summary;
//     (d) every touched page under docs/reports is judged by tools/report-landing-version.mjs itself, scoped to the
//         pages this PR touched;
//     (c) the tests are the pre-flight's, reused when the merge carries the tested tree; a re-run at main happens
//         only when it does not, and the receipt names the reason.
//
// WHAT IT WRITES. One JSON receipt per PR under the panel's state directory, `<stateDir>/landing-receipts/pr-<n>.json`
// (lib/landing-receipt.js owns the path and the reading), carrying the row id, the PR, the merge commit, the tested
// sha and tree, the per-file blob verdict, the per-test counts (and whether they were reused), the report-version
// verdict and the timestamps. The receipt is the artifact: a red receipt is a red landing even though the merge
// succeeded, and it names the file or the test that is red.
//
// WHO ACTS ON IT. This tool REPORTS and never fails a landing - the merge cannot be undone. The QUEUE refuses:
// `state: "done"` on a row that names a PR needs a GREEN POST-MERGE receipt, and the refusal prints this command.
// tools/land-pr.mjs runs the pre-flight before its merge and the cheap proof after it.
//
//   npm run verify:landing -- <pr>                 the phase the PR's state asks for, receipt written, table printed
//   npm run verify:landing -- <pr> --pre           force the pre-flight (before the merge)
//   npm run verify:landing -- <pr> --post          force the post-merge proof
//   npm run verify:landing -- <pr> --json          the receipt itself on stdout, nothing else
//   npm run verify:landing -- <pr> --row 1576      stamp the queue row the receipt belongs to
//   npm run verify:landing -- <pr> --repo <path>   the repo to verify (default: the one this runs in)
//   npm run verify:landing -- <pr> --no-fetch      do not fetch the base first
//   npm run verify:landing -- <pr> --timeout 300   per-test-file bound, in seconds (default 300)
//   npm run verify:landing -- <pr> --budget 900    the whole test phase's bound, in seconds (default 900)
//   npm run verify:landing -- <pr> --receipts <d>  write and read receipts here (default: the panel's state dir)
//   npm run verify:landing -- <pr> --pr-json <f>   read the PR record from a file instead of gh (a proof fixture)
//   npm run verify:landing -- <pr> --gh-script <f> run that script instead of `gh` (a stand-in host)
//
// Exit codes: 0 every part of the phase proved and the receipt is green; 1 the receipt is RED (the reason printed,
// naming the file or the test); 2 nothing could be judged at all (no repo, an unreadable PR record).

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RECEIPT_SCHEMA, readReceipt, readReceipts, resolveStateDir, writeReceipt } from "../lib/landing-receipt.js";
import { REPORT_DIR, checkReportVersions } from "./report-landing-version.mjs";

const SHORT = (sha) => String(sha || "").slice(0, 7);

// ---------- what counts as a touched test, and as a touched page ----------

// The suite is one node process per test file (tools/test-changed.mjs says so in its own header), so "the tests it
// touched" is a set of FILES, and a file is run whole. `test/*.test.js` is the shape this repo ships; `.mjs` and the
// e2e `.spec.mjs` are here because a landing can touch one of those and the rule is about the test, not the suffix.
export const TEST_FILE = /^test\/.*\.(test|spec)\.(?:js|mjs|cjs)$/i;
export const REPORT_PAGE = new RegExp(`^${REPORT_DIR}/.*\\.html$`, "i");

export const isTestFile = (p) => TEST_FILE.test(String(p || "").replace(/\\/g, "/"));
export const isReportPage = (p) => REPORT_PAGE.test(String(p || "").replace(/\\/g, "/"));

/** One touched file's verdict: the tested commit's blob and main's blob, compared as shas (absence is a value too). */
export function fileVerdict({ path: rel, tip = null, main = null } = {}) {
  const want = tip == null ? null : String(tip);
  const got = main == null ? null : String(main);
  return { path: rel, tip: want, main: got, ok: want === got };
}

/**
 * The counts node's test reporter prints, read from either reporter: TAP (`# pass 3`) or the spec reporter
 * (`i pass 3`). A number the output does not carry is null - never zero, because zero is a claim.
 */
export function parseTestCounts(text) {
  const t = String(text || "");
  const num = (...patterns) => {
    for (const re of patterns) {
      const m = re.exec(t);
      if (m) return Number(m[1]);
    }
    return null;
  };
  return {
    tests: num(/^# tests (\d+)$/m, /^\u2139 tests (\d+)$/m),
    pass: num(/^# pass (\d+)$/m, /\u2139 pass (\d+)$/m),
    fail: num(/^# fail (\d+)$/m, /\u2139 fail (\d+)$/m),
    cancelled: num(/^# cancelled (\d+)$/m, /\u2139 cancelled (\d+)$/m),
    skipped: num(/^# skipped (\d+)$/m, /\u2139 skipped (\d+)$/m),
    todo: num(/^# todo (\d+)$/m, /\u2139 todo (\d+)$/m),
  };
}

/**
 * THE VERDICT, as a decision over facts, so the whole rule is pinnable without a repository or a network. `pr` is
 * the normalized pull request (see `normalisePr`), `files` are `fileVerdict` results, `tests` are the per-file runs,
 * `reports` is the scoped report-version read (null when the PR touched no page), and `phase` says which half is
 * being judged: a PRE-FLIGHT has no merge to read yet, so it is red only for what it can see.
 */
export function landingVerdict({ pr = null, files = [], tests = [], reports = null, phase = "post" } = {}) {
  const reds = [];
  const said = (kind, rel, message) => reds.push({ kind, path: rel || null, message });
  if (phase !== "pre") {
    if (!pr || !pr.number) said("pr", null, "no pull request could be read, so there is no landing to verify");
    else if (!pr.merged) said("pr", null, `PR #${pr.number} reads ${pr.state || "unknown"}, not MERGED - there is no landing to verify`);
    else if (!pr.mergeCommit) said("pr", null, `PR #${pr.number} reads MERGED but names no merge commit, so nothing on main can be attributed to it`);
  }
  for (const f of files) {
    if (f && f.ok) continue;
    const want = f && f.tip ? `blob ${SHORT(f.tip)}` : "no blob (the change deleted it)";
    const got = f && f.main ? `blob ${SHORT(f.main)}` : "no blob (absent on main)";
    said("blob", f && f.path, `${f && f.path} is ${got} on origin/main, not the ${want} the tested commit carries`);
  }
  for (const t of tests) {
    if (t && t.ok) continue;
    const rel = t && t.path;
    if (t && t.budget) said("test", rel, `${rel} was NOT RUN: the test budget was spent before it started, so its landing is unproved`);
    else if (t && t.timeout) said("test", rel, `${rel} did not finish inside its ${t.timeoutS}s bound, so it is unproved`);
    else if (t && t.ran === false) said("test", rel, `${rel} could not be run - ${t.why || "the runner did not start"}`);
    else said("test", rel, `${rel} FAILS (${t ? `${t.pass == null ? "?" : t.pass} pass, ${t.fail == null ? "?" : t.fail} fail` : "no counts"})${t && t.why ? ` - ${t.why}` : ""}`);
  }
  if (reports && reports.judged && !reports.ok) {
    for (const f of reports.findings || []) said("report", f.path, String(f.message || `${f.path} does not declare the release that carries it`));
  }
  return {
    ok: reds.length === 0,
    reds,
    counts: {
      files: files.length,
      files_ok: files.filter((f) => f && f.ok).length,
      tests: tests.length,
      tests_ok: tests.filter((t) => t && t.ok).length,
      reports: reports && reports.judged ? (reports.pages || []).length : 0,
    },
  };
}

// ---------- git, bounded and quiet ----------

function git(repo, args, { timeout = 60000, id = false } = {}) {
  const identity = id ? ["-c", "user.name=landing receipt", "-c", "user.email=landing-receipt@invalid", "-c", "commit.gpgsign=false"] : [];
  try {
    return execFileSync("git", ["-C", repo, ...identity, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    }).trim();
  } catch {
    return null;
  }
}

// `!== null`, never a truthiness test: `git cat-file -e` and `git merge-base --is-ancestor` SUCCEED SILENTLY, so a
// successful check answers "" - which reads as failure to `Boolean()` and is exactly the shape that made every tip
// look absent on the first run of this tool.
const gitOk = (repo, args, opts) => git(repo, args, opts) !== null;

function repoRootOf(dir) {
  const root = git(dir, ["rev-parse", "--show-toplevel"]);
  return root || null;
}

/** The blob sha of `rel` at `ref`, or null when the ref does not carry that path (a deletion is a value). */
export function blobAt(repo, ref, rel) {
  const sha = git(repo, ["rev-parse", "--verify", "--quiet", `${ref}:${rel}`]);
  return sha && /^[0-9a-f]{40,64}$/i.test(sha) ? sha : null;
}

/** The blob of every touched test file at one ref, as `{path: sha|null}` - the key a reused test run is matched on. */
export function testBlobs(repo, ref, files = []) {
  const out = {};
  for (const rel of files.filter(isTestFile)) out[rel] = blobAt(repo, ref, rel);
  return out;
}

/** A stable key over the base, the tested tree and the touched test blobs: the same content is a free re-check. */
export function testKey({ baseCommit = null, testedTree = null, blobs = {} } = {}) {
  const body = JSON.stringify({ base: baseCommit, tree: testedTree, blobs: Object.keys(blobs).sort().map((k) => [k, blobs[k]]) });
  return createHash("sha256").update(body).digest("hex").slice(0, 32);
}

// ---------- the pull request ----------

/**
 * The PR record, normalized off gh's `--json` shape (or a fixture that copies it): `mergeCommit` is an object with
 * an `oid` in gh's answer, `files` are objects with a `path`, and `state` is the host's word uppercased.
 */
export function normalisePr(raw) {
  const doc = raw && typeof raw === "object" ? raw : {};
  const number = Number(doc.number);
  const state = String(doc.state || "").trim().toUpperCase();
  const mergeCommit =
    (doc.mergeCommit && typeof doc.mergeCommit === "object" ? String(doc.mergeCommit.oid || "") : String(doc.mergeCommit || "")).trim() || null;
  const headName = String(doc.headRefName || doc.head || "").trim() || null;
  const headCommit = String(doc.headRefOid || doc.headCommit || "").trim() || null;
  const files = (Array.isArray(doc.files) ? doc.files : [])
    .map((f) => (typeof f === "string" ? f : f && f.path))
    .map((p) => String(p || "").trim())
    .filter(Boolean);
  return {
    number: Number.isFinite(number) && number > 0 ? number : null,
    url: String(doc.url || "").trim() || null,
    state: state || null,
    merged: state === "MERGED",
    mergeCommit,
    base: String(doc.baseRefName || "").trim() || null,
    head: headName,
    headCommit,
    files: [...new Set(files)],
  };
}

export const PR_JSON_FIELDS = "number,url,state,mergeCommit,baseRefName,headRefName,headRefOid,mergeable,mergeStateStatus,files";

function ghRunner(opt = {}) {
  if (!opt.gh) return (args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 });
  return (args) => execFileSync(process.execPath, [opt.gh, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 });
}

export function readPr(gh, pr) {
  const out = gh(["pr", "view", String(pr), "--json", PR_JSON_FIELDS]);
  return normalisePr(JSON.parse(out));
}

// ---------- the scratch checkout, its cleanup, and the one test run ----------

// THE FAMILY THESE BOXES LIVE IN, and the reader's ruling on what it means. `wag-verify-landing-*` under os.tmpdir()
// is a REGISTERED WORKTREE for as long as the check runs, and the panel draws it on the chart with no thread and no
// job - which the reader ruled is GOOD: it shows a landing being checked. What must not happen is the row or the
// directory outliving the check. So the cleanup is three layers, and each one is here rather than in a caller:
//
//   1. REMOVAL ON EVERY PATH that can return: one `finally` around each sandbox's whole life (`rebaseOnto`,
//      `runTests`), plus a process-level registry armed on the first box and drained by the "exit" hook - which is
//      what a thrown test, a failed assert, an early return and an uncaught exception all pass through - and by the
//      SIGINT/SIGTERM/SIGBREAK handlers, which remove and then exit. The only way out without removing is the
//      process being killed outright (TerminateProcess, a power cut).
//   2. `git worktree prune` after every removal, so a registration whose directory is gone cannot linger.
//   3. A SWEEP at the start of every run (`sweepSandboxes`, and `--sweep` on its own) that finishes what a hard kill
//      could not: a registered `wag-verify-landing-*` box is removed when its owner stamp says its process is dead,
//      or when the directory is gone, or when the box carries no stamp AND is older than the threshold. A box whose
//      owner is ALIVE is never touched, which is the "never a registered live one" rule.
export const SANDBOX_FAMILY = "wag-verify-landing-";
const LIVE_SANDBOXES = new Set();
let cleanupArmed = false;

/** The boxes this process still owes a removal for. */
export const liveSandboxes = () => [...LIVE_SANDBOXES].map((made) => made.dir || made.box).filter(Boolean);

function armCleanup() {
  if (cleanupArmed) return;
  cleanupArmed = true;
  const drain = (code) => {
    for (const made of [...LIVE_SANDBOXES]) dropWorktree(null, made);
    if (code != null) process.exit(code);
  };
  try {
    process.on("exit", () => drain(null));
  } catch {
    /* a runtime without process events still has the finally blocks */
  }
  for (const sig of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) {
    try {
      process.on(sig, () => {
        drain(sig === "SIGINT" ? 130 : 143);
      });
    } catch {
      /* a signal this platform does not deliver is not a handler this process needs */
    }
  }
}

/**
 * A registered worktree of `ref` in a fresh box, or an error. The box carries an owner stamp (`owner.json`: the pid
 * and the time) that the sweep reads to tell a live check from a dead one, and every path out of this module removes
 * it: see the three layers above.
 */
export function makeWorktree(repo, ref, { parent = null } = {}) {
  const box = parent || mkdtempSync(path.join(os.tmpdir(), SANDBOX_FAMILY));
  const dir = path.join(box, "content");
  writeFileSync(path.join(box, "owner.json"), `${JSON.stringify({ pid: process.pid, at: new Date().toISOString(), repo: path.resolve(repo) }, null, 2)}` + String.fromCharCode(10), "utf8");
  const made = spawnSync("git", ["-C", repo, "worktree", "add", "--detach", dir, ref], {
    encoding: "utf8",
    timeout: 120000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (made.status !== 0) {
    const why = String((made.stderr || made.stdout || "").trim().split(String.fromCharCode(10))[0] || "git worktree add failed");
    dropWorktree(repo, { dir: null, box });
    return { ok: false, dir: null, box: null, error: why };
  }
  const live = { repo, dir, box, commit: git(dir, ["rev-parse", "HEAD"]) };
  LIVE_SANDBOXES.add(live);
  armCleanup();
  return { ok: true, ...live };
}

/**
 * Remove one box: the worktree registration, then the directory, then a prune. Safe to call twice and safe to call
 * with a half-made box. `repo` may be null, in which case the worktree's own `.git` file names the repository.
 */
export function dropWorktree(repo, made) {
  if (!made) return;
  const dir = made.dir || null;
  if (dir && existsSync(dir)) {
    const target = repo || null;
    const removed = spawnSync("git", target ? ["-C", target, "worktree", "remove", "--force", dir] : ["-C", dir, "worktree", "remove", "--force", dir], {
      encoding: "utf8",
      timeout: 120000,
    });
    if (removed.status !== 0) {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        /* the prune below still runs: a registration whose directory is gone must not linger */
      }
    }
  }
  // LAYER 2: a registration whose directory is gone is pruned away, in the repository the box came from.
  const forPrune = repo || made.repo || null;
  if (forPrune) spawnSync("git", ["-C", forPrune, "worktree", "prune"], { encoding: "utf8", timeout: 60000 });
  if (made.box) {
    try {
      rmSync(made.box, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      /* a box that could not be removed is named by the next sweep, which reads its owner stamp */
    }
  }
  if (made.dir || made.box) {
    for (const live of [...LIVE_SANDBOXES]) if (live.dir === made.dir || live.box === made.box) LIVE_SANDBOXES.delete(live);
  }
}

/** Is the process that made this box still running? */
function ownerAlive(box) {
  try {
    const doc = JSON.parse(readFileSync(path.join(box, "owner.json"), "utf8"));
    const pid = Number(doc && doc.pid);
    if (!Number.isFinite(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finish what a hard kill could not (layer 3). Registered `wag-verify-landing-*` worktrees under `root` are removed
 * when their owner stamp's process is dead, when the directory is gone, or when they carry no stamp and are older
 * than `olderMs`. A box whose owner is alive is never touched. Returns what it removed, so a run can print it.
 */
export function sweepSandboxes(repo, { root = os.tmpdir(), olderMs = 30 * 60 * 1000, now = Date.now() } = {}) {
  const out = { removed: [], pruned: [], kept: [], error: null };
  const listed = git(repo, ["worktree", "list", "--porcelain"]);
  if (listed == null) {
    out.error = "git worktree list could not be read";
    return out;
  }
  const rootPath = path.resolve(root);
  for (const blockText of listed.split(String.fromCharCode(10) + String.fromCharCode(10))) {
    const line = /^worktree (.+)$/m.exec(blockText);
    if (!line) continue;
    const at = line[1].trim();
    const box = path.dirname(at);
    if (!path.basename(box).startsWith(SANDBOX_FAMILY)) continue;
    if (!path.resolve(at).startsWith(rootPath)) continue;
    const present = existsSync(at);
    const stamped = existsSync(path.join(box, "owner.json"));
    let why = null;
    if (!present) why = "the directory is gone";
    else if (stamped && !ownerAlive(box)) why = "its owner process is dead";
    else if (!stamped && now - statSync(box).mtimeMs > olderMs) why = `no owner stamp and older than ${Math.round(olderMs / 60000)} min`;
    if (!why) {
      out.kept.push(at);
      continue;
    }
    dropWorktree(repo, { dir: at, box });
    (present ? out.removed : out.pruned).push(at);
  }
  // THE OTHER HALF OF THE FAMILY: a box whose registration is already gone but whose DIRECTORY is still there - what
  // a kill during `git worktree add`, or the removal of a directory that could not be deleted at the time, leaves.
  // It is only ever an EMPTY box (the stamp and nothing else) whose owner is dead or absent, never a live one, and a
  // box with no stamp at all must be a minute old before it is touched - the microsecond between mkdtemp and the
  // stamp must not read as a dead run.
  try {
    for (const name of readdirSync(rootPath)) {
      if (!name.startsWith(SANDBOX_FAMILY)) continue;
      const box = path.join(rootPath, name);
      if (out.kept.some((at) => path.dirname(at) === box)) continue;
      const entries = readdirSync(box);
      const stamped = entries.includes("owner.json");
      const rest = entries.filter((e) => e !== "owner.json");
      if (rest.length) continue; // anything but a stamp is a tree, and a tree is not this sweep's to delete
      if (stamped && ownerAlive(box)) {
        out.kept.push(box);
        continue;
      }
      if (!stamped && now - statSync(box).mtimeMs < 60000) {
        out.kept.push(box);
        continue;
      }
      rmSync(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      out.removed.push(box);
    }
  } catch {
    /* a temp directory this process cannot read is not a stale box it can prove */
  }
  return out;
}

/**
 * THE THROWAWAY REBASE: the branch tip, rebased onto the base, in a detached worktree that is never pushed and is
 * removed by the caller. That content is what main will contain after a rebase or squash merge, so a test run there
 * is a test run at main - and it happens ONCE, before the merge, instead of after it.
 */
export function rebaseOnto({ repo, tip, baseRef, timeoutS = 120 } = {}) {
  const made = makeWorktree(repo, tip);
  if (!made.ok) return { ok: false, dir: null, box: made.box, error: `the throwaway tree could not be cut - ${made.error}` };
  const res = spawnSync(
    "git",
    ["-C", made.dir, "-c", "user.name=landing receipt", "-c", "user.email=landing-receipt@invalid", "-c", "commit.gpgsign=false", "rebase", baseRef],
    { encoding: "utf8", timeout: timeoutS * 1000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
  );
  if (res.status !== 0) {
    const said = String(res.stderr || res.stdout || "").trim().split("\n").filter(Boolean).slice(-2).join(" | ") || "git rebase failed";
    return { ok: false, dir: made.dir, box: made.box, conflict: true, error: said };
  }
  return {
    ok: true,
    dir: made.dir,
    box: made.box,
    sha: git(made.dir, ["rev-parse", "HEAD"]),
    tree: git(made.dir, ["rev-parse", "HEAD^{tree}"]),
  };
}

/**
 * Run one test file. `node --test <file>` is the file's own run (the whole suite is tools/test-changed.mjs's job,
 * never this tool's), with a bound on the child AND on node's own per-test clock, so a wedged file is a red with a
 * name rather than a hang.
 */
export function runTestFile(worktree, rel, { timeoutS = 300 } = {}) {
  const file = path.join(worktree, rel);
  if (!existsSync(file)) {
    return { path: rel, ok: false, ran: false, why: "the file is not in the tree the change carries", pass: null, fail: null, ms: 0 };
  }
  // THE CHILD IS NOT INSIDE THE PARENT'S TEST RUN. When this tool is called from a test (this repo's own suite does
  // exactly that), the process it runs in carries node's test-runner context in the environment, and a `node --test`
  // child that inherits it answers "run() is being called recursively within a test file. skipping running files" and
  // runs nothing - a green-looking skip that is really a red. The context is stripped, and nothing else is: NODE_OPTIONS
  // and the rest of the environment are the run's own.
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  for (const key of Object.keys(env)) if (/^NODE_TEST/i.test(key)) delete env[key];
  const started = Date.now();
  const res = spawnSync(process.execPath, ["--test", `--test-timeout=${Math.max(1000, timeoutS * 1000)}`, rel], {
    cwd: worktree,
    encoding: "utf8",
    timeout: timeoutS * 1000 + 20000,
    maxBuffer: 32 * 1024 * 1024,
    env,
  });
  const ms = Date.now() - started;
  const out = `${res.stdout || ""}${res.stderr || ""}`;
  const counts = parseTestCounts(out);
  const timedOut = res.error && String(res.error.code || "") === "ETIMEDOUT";
  const ok = !timedOut && res.status === 0 && counts.fail === 0;
  // THE FAILING LINE, not the tail of the report: the receipt has to name the assertion a reader can go and look at.
  // Node picks its reporter by context (spec here, TAP under another harness), so both shapes are read: `not ok 1 -
  // <name>` with the `error:` line, or `AssertionError ...: <sentence>` with the value line under it.
  const failure = (() => {
    const lines = String(out).split("\n").map((l) => l.trim());
    const notOk = lines.find((l) => /^not ok \d+/.test(l));
    const errAt = lines.findIndex((l) => /^(AssertionError|Error|TypeError|ReferenceError|SyntaxError)\b/.test(l) || /^error:/i.test(l));
    const next = errAt >= 0 ? lines.slice(errAt + 1).find((l) => l && !l.startsWith("at ")) : null;
    if (notOk) return [notOk, errAt >= 0 ? lines[errAt] : null, next].filter(Boolean).join(" / ").slice(0, 240);
    if (errAt >= 0) return [lines[errAt], next].filter(Boolean).join(" / ").slice(0, 240);
    return (lines.filter((l) => l && !l.startsWith("at ")).slice(-1)[0] || "the runner printed nothing").slice(0, 240);
  })();
  return {
    path: rel,
    ok,
    ran: !timedOut,
    timeout: Boolean(timedOut),
    timeoutS,
    ms,
    status: res.status,
    pass: counts.pass,
    fail: counts.fail,
    tests: counts.tests,
    skipped: counts.skipped,
    why: ok ? null : timedOut ? `did not finish inside ${timeoutS}s` : failure,
  };
}

/**
 * Run a set of test files inside one worktree, bounded per file and for the phase. A file the budget cannot reach is
 * RED and named - fail closed - because "not run" is not green.
 */
export function runTests({ worktree, files = [], timeoutS = 300, budgetS = 900, onLine = () => {} } = {}) {
  const tests = [];
  const started = Date.now();
  for (const rel of files) {
    const spent = (Date.now() - started) / 1000;
    if (spent >= budgetS) {
      tests.push({ path: rel, ok: false, budget: true, ran: false, pass: null, fail: null, why: `the ${budgetS}s test budget was spent` });
      continue;
    }
    const bound = Math.max(10, Math.min(timeoutS, budgetS - spent));
    onLine(`landing-receipt: running ${rel} (bound ${Math.round(bound)}s)`);
    tests.push(runTestFile(worktree, rel, { timeoutS: Math.round(bound) }));
  }
  return tests;
}

/** A green test run this receipt already holds for the SAME content is free: the same tests, the same blobs, the same tree. */
export function reusableTests({ previous = null, blobs = {}, testedTree = null } = {}) {
  if (!previous || !Array.isArray(previous.tests) || !previous.tests.length) return null;
  if (!previous.tests.every((t) => t && t.ok)) return null;
  if (previous.tested_tree && testedTree && previous.tested_tree !== testedTree) return null;
  const was = previous.test_blobs && typeof previous.test_blobs === "object" ? previous.test_blobs : {};
  const now = blobs || {};
  const same = Object.keys(now).length === Object.keys(was).length && Object.keys(now).every((k) => now[k] && was[k] === now[k]);
  return same ? previous.tests : null;
}

// ---------- (d) the pages, through the tool that owns the rule ----------

/**
 * The report-version verdict for the pages this PR touched, read through tools/report-landing-version.mjs at the
 * commit that CARRIES the release, not only at the merge commit. Never re-implemented: the field, the release tag
 * that first carried the page and the `undeclared` rule are that tool's, and this function only scopes its answer to
 * the pages the PR touched.
 *
 * WHY `ref` AND NOT ALWAYS THE MERGE COMMIT (queue row 1577). The version a landing carries is written by the lander
 * in its own commit AT THE MERGED TIP, above the merge, so the merge commit declares the TARGET's number and the
 * landing's number is one commit higher. A page judged at the merge commit would be compared with a number its
 * release does not carry - the mismatch this gate exists to catch, manufactured by the landing itself. The caller
 * passes the commit the landing left (the base's tip); `releaseCarrying` then finds the FIRST tag that ships the
 * page, which is the right answer however far main has moved since.
 */
export function judgeReports({ repo, pagePaths = [], mergeCommit = null, base = null, ref = null } = {}) {
  const pages = (pagePaths || []).filter(isReportPage);
  if (!pages.length) return { judged: false, ok: true, pages: [], findings: [], why: "the PR touched no page under docs/reports" };
  if (!mergeCommit) return { judged: true, ok: false, pages, findings: pages.map((p) => ({ path: p, message: `${p} cannot be judged: the PR names no merge commit` })) };
  // The base is the branch the page LANDED ON, not the commit before the merge: the release that carries a page is
  // often tagged at the merge commit or after it, and a base of `mergeCommit^1` stops the first-parent walk one
  // commit too early to see its own tag. `changedPages` then reads an empty range (the merge is an ancestor of the
  // base), so the `undeclared` rule cannot misfire on the pages that landed after this one.
  const read = checkReportVersions({ root: repo, ref: ref || mergeCommit, base: base || `${mergeCommit}^1`, limit: 0 });
  if (read.code === 2) {
    return { judged: true, ok: false, pages, findings: pages.map((p) => ({ path: p, message: `${p} could not be judged - ${read.error}` })), error: read.error };
  }
  const wanted = new Set(pages);
  const findings = (read.findings || []).filter((f) => wanted.has(f.path));
  const claims = (read.claims || []).filter((c) => wanted.has(c.path));
  // A touched page the check makes no statement about (no field, and not added by a version-writing change) is not a
  // finding of that tool - but "the field matches the release that carries it" is unproved for it, and this gate is
  // fail-closed, so it is named here rather than passed.
  const spokeFor = new Set([...claims.map((c) => c.path), ...findings.map((f) => f.path)]);
  for (const p of pages) {
    if (!spokeFor.has(p)) {
      findings.push({
        path: p,
        message: `${p} carries no landing-version field, so the release that carries it cannot be compared - add <meta name="landing-version" content="<version>"> to its head`,
      });
    }
  }
  return { judged: true, ok: findings.length === 0, pages, claims, findings, version: read.version || null, ref: read.ref || mergeCommit };
}

// ---------- the verifier ----------

/**
 * Verify one PR's landing. Synchronous (every step is a bounded child process), so tools/land-pr.mjs can call it
 * around its merge without going async, and every failure is a receipt rather than a throw.
 *
 * `phase` is "pre" (the throwaway rebase and the ONE test run), "post" (the cheap proofs after the merge) or "auto"
 * (post when the PR reads MERGED, pre otherwise).
 */
export function verifyLanding({
  pr = null,
  repo = null,
  remote = "origin",
  base = "main",
  fetch = true,
  timeoutS = 300,
  budgetS = 900,
  stateDir = null,
  row = null,
  phase = "auto",
  prJson = null,
  gh = null,
  now = () => new Date().toISOString(),
  onLine = () => {},
} = {}) {
  const at = now();
  const say = (line) => onLine(line);
  const root = repo || repoRootOf(process.cwd());
  if (!root || !existsSync(root)) {
    return { ok: false, code: 2, error: "not inside a git repository, and no --repo was named", receipt: null, path: null };
  }
  const state = stateDir || resolveStateDir();
  const redsEarly = [];
  let record = null;
  if (prJson) {
    try {
      record = normalisePr(JSON.parse(readFileSync(prJson, "utf8")));
    } catch (e) {
      return { ok: false, code: 2, error: `the PR record ${prJson} could not be read - ${String((e && e.message) || e)}`, receipt: null, path: null };
    }
  } else {
    try {
      record = readPr(gh || ghRunner({}), pr);
    } catch (e) {
      const why = String((e && e.stderr) || (e && e.message) || e).trim().split("\n")[0] || "unknown error";
      return { ok: false, code: 2, error: `the pull request could not be read - ${why}`, receipt: null, path: null };
    }
  }
  const number = record.number || Number(pr) || null;
  if (!number) return { ok: false, code: 2, error: "no pull request number was given and the record names none", receipt: null, path: null };
  const mode = phase === "auto" ? (record.merged ? "post" : "pre") : phase;

  say(`landing-receipt: PR #${number} reads ${record.state || "unknown"} - the ${mode === "pre" ? "pre-flight" : "post-merge proof"} runs`);

  const baseRef = `refs/remotes/${remote}/${base}`;
  if (fetch) {
    const fetched = spawnSync("git", ["-C", root, "fetch", "--prune", remote, base], {
      encoding: "utf8",
      timeout: 120000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    if (fetched.status !== 0) redsEarly.push(`the fetch of ${remote}/${base} failed - ${String((fetched.stderr || "").trim().split("\n")[0] || "git fetch failed")}`);
  }
  if (!gitOk(root, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`])) {
    return { ok: false, code: 2, error: `${baseRef} cannot be read in ${root}, so nothing at main can be compared`, receipt: null, path: null };
  }
  const mainCommit = git(root, ["rev-parse", baseRef]);
  // LAYER 3, AT THE START: finish what a hard-killed earlier run could not. It never touches a box whose owner is
  // alive, so a verifier running beside this one is left alone. Best effort: a sweep that cannot read the list is a
  // line in the log, never a refusal of this run.
  try {
    const swept = sweepSandboxes(root);
    if (swept.removed.length || swept.pruned.length) say(`landing-receipt: swept ${swept.removed.length + swept.pruned.length} stale verifier box(es) from an earlier run`);
  } catch (e) {
    say(`landing-receipt: the stale-box sweep could not run - ${String((e && e.message) || e).split(String.fromCharCode(10))[0]}`);
  }
  const previous = readReceipt(state, number);
  // The base the receipt names is the one the tests were run against: reading it AFTER a merge would name the merge
  // commit itself, and a reader comparing "base tested" with "merge parent" would then be comparing a commit with
  // itself. `main_commit` is what main reads now; `base_commit` is what the pre-flight rebased onto.
  const baseCommit = previous && previous.base_commit ? previous.base_commit : mainCommit;
  const testFiles = record.files.filter(isTestFile);

  // The branch tip: what the pre-flight rebases, and the fallback the post run compares with when no tested sha exists.
  let tip = null;
  if (record.headCommit && gitOk(root, ["cat-file", "-e", `${record.headCommit}^{commit}`])) tip = record.headCommit;
  if (!tip && record.head) {
    const tracking = `refs/remotes/${remote}/${record.head}`;
    if (gitOk(root, ["rev-parse", "--verify", "--quiet", `${tracking}^{commit}`])) tip = git(root, ["rev-parse", tracking]);
    if (!tip) {
      const got = spawnSync("git", ["-C", root, "fetch", "--quiet", remote, record.head], {
        encoding: "utf8",
        timeout: 120000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      });
      if (got.status === 0 && gitOk(root, ["rev-parse", "--verify", "--quiet", `${tracking}^{commit}`])) tip = git(root, ["rev-parse", tracking]);
    }
  }

  let tests = [];
  let testedSha = null;
  let testedTree = null;
  let testedFrom = null;
  let testsRan = 0;
  let testsReused = 0;
  let runReason = null;

  if (mode === "pre") {
    // ---- THE ONE TEST RUN: the throwaway rebase onto current main ----
    if (!tip) {
      redsEarly.push("the branch tip is not in this clone, so the content main would contain cannot be built");
    } else {
      const rebased = rebaseOnto({ repo: root, tip, baseRef, timeoutS: Math.max(60, Math.min(timeoutS, budgetS)) });
      try {
        if (!rebased.ok) {
          redsEarly.push(
            `the branch does not rebase cleanly onto ${remote}/${base} - ${rebased.error}. That content is what main would contain, so it cannot be proved, and land:pr's rebase merge would refuse it too - rebase the branch and run this again`,
          );
        } else {
          testedSha = rebased.sha;
          testedTree = rebased.tree;
          testedFrom = "throwaway rebase onto origin/main";
          const blobs = testBlobs(root, testedSha, testFiles);
          const reuse = testFiles.length ? reusableTests({ previous, blobs, testedTree }) : null;
          if (reuse) {
            tests = reuse;
            testsReused = reuse.length;
            runReason = `the same content was already tested at ${SHORT(previous.tested_sha || testedSha)} - the counts are reused, no process started`;
            say(`landing-receipt: ${runReason}`);
          } else if (testFiles.length) {
            tests = runTests({ worktree: rebased.dir, files: testFiles, timeoutS, budgetS, onLine: say });
            testsRan = tests.filter((t) => t.ran !== false).length;
            runReason = `the touched tests were run once, on the rebase of the branch onto ${remote}/${base} at ${SHORT(baseCommit)} (tested commit ${SHORT(testedSha)})`;
          } else {
            runReason = "the PR touched no test file, so no worktree was made for tests and no process started";
          }
        }
      } finally {
        if (rebased && rebased.dir) dropWorktree(root, rebased);
      }
    }
  }

  // ---- the touched files against main ----
  const files = [];
  if (mode === "post" && record.merged && record.mergeCommit) {
    const comparand = testedSha || (previous && previous.tested_sha) || tip;
    if (comparand) {
      for (const rel of record.files) files.push(fileVerdict({ path: rel, tip: blobAt(root, comparand, rel), main: blobAt(root, record.mergeCommit, rel) }));
    } else {
      for (const rel of record.files) files.push({ path: rel, tip: null, main: blobAt(root, record.mergeCommit, rel), ok: false, why: "no tested commit and no branch tip to compare with" });
    }
  }

  // ---- the tests after the merge: reused when the merge carries the tested tree, re-run when main moved ----
  if (mode === "post" && record.merged) {
    if (testFiles.length) {
      const mergeTree = record.mergeCommit ? git(root, ["rev-parse", `${record.mergeCommit}^{tree}`]) : null;
      const mergeParent = record.mergeCommit ? git(root, ["rev-parse", `${record.mergeCommit}^1`]) : null;
      const known = testedTree || (previous && previous.tested_tree) || null;
      const sameContent = Boolean(known && mergeTree && known === mergeTree);
      if (sameContent) {
        const blobs = testBlobs(root, record.mergeCommit, testFiles);
        const reuse = reusableTests({ previous, blobs, testedTree: mergeTree });
        if (reuse) {
          tests = reuse;
          testsReused = reuse.length;
          testedSha = testedSha || (previous && previous.tested_sha) || null;
          testedTree = mergeTree;
          testedFrom = testedFrom || (previous && previous.tested_from) || "throwaway rebase onto origin/main";
          runReason = `the merge carries the tested tree ${SHORT(mergeTree)} (parent ${SHORT(mergeParent)}, base tested ${SHORT(baseCommit)}), so the pre-flight's counts stand - no test process was started after the merge`;
        } else {
          runReason = `the merge carries the tested tree ${SHORT(mergeTree)} but the receipt holds no green run for these test blobs, so they are run at main`;
        }
      } else if (known) {
        runReason = `main moved underneath: the merge carries tree ${SHORT(mergeTree)}, not the tested ${SHORT(known)}, so the touched tests are run again at main - this is the one re-run the cost model allows`;
      } else {
        runReason = "no pre-flight receipt exists for this PR, so the touched tests are run at main";
      }
      if (!tests.length) {
        const worktree = makeWorktree(root, mainCommit);
        try {
          if (!worktree.ok) {
            for (const rel of testFiles) tests.push({ path: rel, ok: false, ran: false, why: `the clean checkout of main could not be made - ${worktree.error}`, pass: null, fail: null });
          } else {
            tests = runTests({ worktree: worktree.dir, files: testFiles, timeoutS, budgetS, onLine: say });
            testsRan = tests.filter((t) => t.ran !== false).length;
            testedSha = testedSha || git(worktree.dir, ["rev-parse", "HEAD"]);
            testedTree = mergeTree;
            testedFrom = "clean worktree of main";
          }
        } finally {
          if (worktree && worktree.dir) dropWorktree(root, worktree);
        }
      }
    } else {
      runReason = "the PR touched no test file, so no worktree was made and no process started";
    }
  }

  // ---- (d) the pages, through the rule's own tool ----
  // Judged at the BASE'S TIP, not at the merge commit: the landing's number is written one commit above the merge
  // (row 1577), so the merge commit declares the number the landing raised FROM. The tip's first tag that ships the
  // page is the release that carries it, which is the comparison the rule wants.
  const tipRef = git(root, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`]) || record.mergeCommit;
  const reports = mode === "post" ? judgeReports({ repo: root, pagePaths: record.files, mergeCommit: record.mergeCommit, base: baseRef, ref: tipRef }) : { judged: false, ok: true, pages: [], findings: [], why: "the page's release is read after the merge, when the release tag exists" };

  const verdict = landingVerdict({ pr: record, files, tests, reports, phase: mode });
  for (const why of redsEarly) verdict.reds.unshift({ kind: mode === "pre" ? "rebase" : "git", path: null, message: why });
  const ok = verdict.ok && redsEarly.length === 0;

  const blobs = testedSha ? testBlobs(root, testedSha, testFiles) : {};
  const receipt = {
    schema: RECEIPT_SCHEMA,
    phase: mode,
    row: Number(row) > 0 ? Math.trunc(Number(row)) : (previous && Number(previous.row) > 0 ? Number(previous.row) : null),
    pr: number,
    url: record.url,
    state: record.state,
    merge_commit: record.mergeCommit,
    base: `${remote}/${base}`,
    base_commit: baseCommit,
    main_commit: mainCommit,
    head: record.head,
    head_commit: tip,
    tested_sha: testedSha,
    tested_tree: testedTree,
    tested_from: testedFrom,
    test_blobs: blobs,
    test_key: testKey({ baseCommit, testedTree, blobs }),
    test_runs: testsRan,
    test_reused: testsReused,
    run_reason: runReason,
    ok,
    reds: verdict.reds,
    counts: verdict.counts,
    files,
    tests,
    reports,
    at,
    by: "verify-landing",
  };
  const written = writeReceipt(state, receipt);
  if (!written.ok) verdict.reds.push({ kind: "receipt", path: null, message: `the receipt could not be written - ${written.error}` });
  return { ok, code: ok ? 0 : 1, receipt, path: written.ok ? written.path : null, error: written.ok ? null : written.error };
}

// ---------- the table ----------

/** The short table a landing prints: one line per file or test that was judged, then the verdict and the receipt. */
export function receiptLines(result, { max = 12 } = {}) {
  const r = result && result.receipt;
  const lines = [];
  if (!r) return [`landing-receipt: not judged - ${(result && result.error) || "no receipt"}`];
  const where = r.phase === "pre" ? "pre-flight" : "post-merge proof";
  const head = `landing-receipt: PR #${r.pr} ${r.state || "unknown"}${r.merge_commit ? ` at ${SHORT(r.merge_commit)}` : ""}`;
  const filesPart = r.phase === "pre" ? "nothing to compare with main yet (the merge is what carries the files)" : `${r.counts.files_ok}/${r.counts.files} files identical`;
  lines.push(`${head}${r.row ? ` (row ${r.row})` : ""} - ${where}: ${filesPart}, ${r.counts.tests_ok}/${r.counts.tests} tests green`);
  const rows = [];
  for (const f of r.files) {
    const verdict = f.ok ? "ok" : "RED";
    rows.push(`  file  ${f.path}  tested ${f.tip ? SHORT(f.tip) : "-"}  main ${f.main ? SHORT(f.main) : "-"}  ${verdict}`);
  }
  for (const t of r.tests) {
    const counts = t.ran === false ? (t.budget ? "not run (budget)" : `not run - ${t.why || "?"}`) : `${t.pass == null ? "?" : t.pass} pass, ${t.fail == null ? "?" : t.fail} fail`;
    rows.push(`  test  ${t.path}  ${counts}  ${t.ok ? "ok" : "RED"}${r.test_reused ? " (reused)" : ""}`);
  }
  if (r.reports && r.reports.judged) {
    const claims = r.reports.claims || [];
    for (const c of claims) rows.push(`  page  ${c.path}  claims ${c.claimed}  carried by ${c.real}${c.tag ? ` (${c.tag})` : " (no release yet)"}  ${c.ok ? "ok" : "RED"}`);
    for (const f of r.reports.findings || []) rows.push(`  page  ${f.path}  ${f.kind || "finding"}: ${f.message}  RED`);
  } else if (r.reports) {
    rows.push(`  page  none judged - ${r.phase === "pre" ? "the release is read after the merge" : `no page touched under ${REPORT_DIR}`}`);
  }
  for (const row of rows.slice(0, max)) lines.push(row);
  if (rows.length > max) lines.push(`  ... and ${rows.length - max} more row${rows.length - max === 1 ? "" : "s"} in the receipt`);
  if (r.run_reason) lines.push(`landing-receipt: tests ${r.test_reused ? `${r.test_reused} reused` : r.test_runs ? `${r.test_runs} file(s) run` : "not run"} - ${r.run_reason}`);
  for (const red of r.reds) lines.push(`landing-receipt: RED - ${red.message}`);
  lines.push(
    r.ok
      ? `landing-receipt: GREEN - ${r.phase === "pre" ? `the content main will contain is proved: ${r.counts.tests}/${r.counts.tests} touched tests pass on the rebase of the branch onto ${SHORT(r.base_commit)}` : `the merge is on main, every touched blob matches the tested commit${r.reports && r.reports.judged ? ", and the touched pages declare the release that carries them" : ""}`}`
      : `landing-receipt: RED - this landing is not proved; the queue will refuse the row's done until a green post-merge receipt exists`,
  );
  lines.push(`landing-receipt: receipt ${result.path || "(not written)"}`);
  return lines;
}

/**
 * THE HOOK tools/land-pr.mjs CALLS, twice: `phase: "pre"` before its merge (the one test run, on the throwaway rebase)
 * and `phase: "post"` after it (the cheap proofs, which reuse those counts when main did not move). It reports and
 * never fails the landing: the merge cannot be undone, so a red receipt is printed and written, and the run's exit
 * code stays the landing's own. Never throws, for the same reason land-pr's own last-resort handler exists.
 */
export function landingReceiptStep({
  repo = process.cwd(),
  remote = "origin",
  base = "main",
  pr = null,
  row = null,
  stateDir = null,
  phase = "post",
  timeoutS = 300,
  budgetS = 900,
  fetch = false,
  now = () => new Date().toISOString(),
} = {}) {
  const lines = [];
  try {
    const result = verifyLanding({
      pr,
      repo,
      remote,
      base,
      fetch,
      timeoutS,
      budgetS,
      stateDir,
      row,
      phase,
      now,
      onLine: (line) => lines.push(line),
    });
    for (const line of receiptLines(result)) lines.push(line);
    return { ok: Boolean(result.ok), lines, receipt: result.receipt || null, path: result.path || null, error: result.error || null };
  } catch (e) {
    const why = String((e && e.message) || e).split("\n")[0];
    lines.push(`landing-receipt: the receipt could not be produced - ${why}; the merge stands and this landing's done will be refused until one exists`);
    return { ok: false, lines, receipt: null, path: null, error: why };
  }
}

// ---------- the CLI ----------

const USAGE = [
  "node tools/verify-landing.mjs <pr> [--pre|--post] [--json] [--row <id>] [--repo <path>] [--base main] [--remote origin]",
  "  Prove a landing the way a second run at main does, at the price of ONE test run:",
  "    --pre (the default until the PR reads MERGED) rebases the branch onto origin/main in a THROWAWAY worktree,",
  "      runs every touched test file there whole (bounded, counts printed), records the tested sha and tree, and",
  "      discards the worktree. No test file touched -> no worktree and no process.",
  "    the post-merge proof (the default once the PR reads MERGED) is cheap git reads: the PR reads MERGED with its",
  "      merge commit, every touched file's blob on origin/main is identical to the TESTED commit's, and every",
  "      touched page under docs/reports declares the release that carries it",
  "      (tools/report-landing-version.mjs owns that rule; it is called, never re-implemented). The pre-flight's",
  "      test counts are reused; the tests run again only when the merge does not carry the tested tree, and the",
  "      receipt says which and why.",
  "  The receipt goes to <stateDir>/landing-receipts/pr-<n>.json. Exit 0 green, 1 red, 2 nothing could be judged.",
];

function parseArgs(argv) {
  const opt = { pr: null, json: false, row: null, repo: null, base: "main", remote: "origin", fetch: true, timeoutS: 300, budgetS: 900, receipts: null, prJson: null, gh: null, phase: "auto", sweep: false, help: false };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = String(argv[i]);
    if (a === "--help" || a === "-h") opt.help = true;
    else if (a === "--json") opt.json = true;
    else if (a === "--no-fetch") opt.fetch = false;
    else if (a === "--pre") opt.phase = "pre";
    else if (a === "--post") opt.phase = "post";
    else if (a === "--sweep") opt.sweep = true;
    else if (a === "--row") opt.row = argv[++i];
    else if (a === "--repo") opt.repo = argv[++i];
    else if (a === "--base") opt.base = argv[++i];
    else if (a === "--remote") opt.remote = argv[++i];
    else if (a === "--timeout") opt.timeoutS = Number(argv[++i]);
    else if (a === "--budget") opt.budgetS = Number(argv[++i]);
    else if (a === "--receipts") opt.receipts = argv[++i];
    else if (a === "--pr-json") opt.prJson = argv[++i];
    else if (a === "--gh-script") opt.gh = argv[++i];
    else if (a.startsWith("-")) throw new Error(`unknown option: ${a}`);
    else rest.push(a);
  }
  opt.pr = rest[0] || null;
  return opt;
}

function main(argv) {
  let opt;
  try {
    opt = parseArgs(argv);
  } catch (e) {
    console.error(`verify-landing: ${e.message}`);
    return 2;
  }
  if (opt.help) {
    for (const line of USAGE) console.log(line);
    return 0;
  }
  if (opt.sweep) {
    const root = opt.repo || process.cwd();
    const swept = sweepSandboxes(root);
    if (swept.error) console.error(`verify-landing: ${swept.error}`);
    console.log(`verify-landing: swept ${swept.removed.length} stale box(es) and pruned ${swept.pruned.length} dead registration(s); ${swept.kept.length} live box(es) kept`);
    for (const at of swept.removed) console.log(`  removed ${at}`);
    for (const at of swept.pruned) console.log(`  pruned ${at}`);
    return swept.error ? 2 : 0;
  }
  const result = verifyLanding({
    pr: opt.pr,
    repo: opt.repo,
    remote: opt.remote,
    base: opt.base,
    fetch: opt.fetch,
    timeoutS: Number.isFinite(opt.timeoutS) && opt.timeoutS > 0 ? opt.timeoutS : 300,
    budgetS: Number.isFinite(opt.budgetS) && opt.budgetS > 0 ? opt.budgetS : 900,
    stateDir: opt.receipts,
    row: opt.row,
    phase: opt.phase,
    prJson: opt.prJson,
    gh: opt.gh ? ghRunner({ gh: opt.gh }) : null,
  });
  if (opt.json) {
    if (result.receipt) console.log(JSON.stringify(result.receipt, null, 2));
    else console.error(JSON.stringify({ ok: false, error: result.error }, null, 2));
  } else {
    for (const line of receiptLines(result)) (result.code === 2 ? console.error : console.log)(line);
    if (result.code === 2 && result.error) console.error(`verify-landing: ${result.error}`);
  }
  return result.code;
}

// The entry-point test every tool here uses, made honest on Windows: real paths, case-insensitive where the
// filesystem is, so a differently spelled path still runs this file.
export function invokedAsScript(argv1 = process.argv[1]) {
  if (!argv1) return false;
  const real = (p) => {
    let at = p;
    try {
      at = realpathSync.native(p);
    } catch {
      /* a path that is not on disk cannot be this file; the path as given keeps the answer about identity */
    }
    return process.platform === "win32" ? at.toLowerCase() : at;
  };
  return real(path.resolve(argv1)) === real(fileURLToPath(import.meta.url));
}

if (invokedAsScript()) {
  process.exitCode = main(process.argv.slice(2));
}
