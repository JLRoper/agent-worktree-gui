#!/usr/bin/env node
// tools/verify-landing.mjs - THE SECOND RUN AT MAIN, AS A COMMAND.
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
// So this tool does the thing that caught them, and writes it down. It proves ALL of:
//
//   (a) THE MERGE IS REAL. The pull request reads MERGED and names its merge commit. A PR that reads OPEN, CLOSED or
//       anything else is a red receipt: there is no landing to verify.
//   (b) EVERY TOUCHED FILE IS ON MAIN, AS THE BRANCH HAD IT. For each path the PR touched, the blob at origin/main is
//       compared with the blob at the branch tip: `git rev-parse <ref>:<path>`, a BLOB SHA compare, never a diff
//       summary. A file the PR deleted must be absent from both. A tip that is not in this clone is red, not
//       "unproved": a landing nobody can compare is a landing nobody has checked.
//   (c) THE TOUCHED TESTS PASS AT MAIN, IN A CLEAN WORKTREE OF MAIN. Not the worker's tree and not the primary
//       checkout's dirty state: `git worktree add --detach <tmp> origin/main`, `node --test <file>` there, one
//       bounded process per file, and the pass/fail counts printed. The worktree is removed in a `finally`, so
//       nothing survives the run. WHEN THE PR TOUCHED NO TEST FILE, NO WORKTREE IS MADE - the honest answer is
//       "not applicable", not a minute spent checking out main to run nothing.
//   (d) THE PAGES UNDER docs/reports DECLARE THE RELEASE THAT CARRIES THEM. tools/report-landing-version.mjs owns
//       that comparison (the field, the tag that first carried the page, the `undeclared` rule); this tool calls it
//       against the merge commit and scopes its findings to the pages the PR touched. It is never re-implemented
//       here.
//
// WHAT IT WRITES. One JSON receipt per PR under the panel's state directory, `<stateDir>/landing-receipts/pr-<n>.json`
// (lib/landing-receipt.js owns the path and the reading), carrying the row id, the PR, the merge commit, the per-file
// blob verdict, the per-test counts, the report-version verdict and the timestamps. The receipt is the artifact: a red
// receipt is a red landing even though the merge succeeded, and it names the file or the test that is red.
//
// WHO ACTS ON IT. This tool REPORTS and never fails a landing - the merge cannot be undone. The QUEUE refuses:
// `state: "done"` on a row that names a PR without a green receipt is refused by lib/assistant/queue-ops.js, with
// the command below spelled out. tools/land-pr.mjs runs this at the end of every landing and prints the table.
//
//   npm run verify:landing -- <pr>                 verify the PR's landing, write its receipt, print the table
//   npm run verify:landing -- <pr> --json          the receipt itself on stdout, nothing else
//   npm run verify:landing -- <pr> --row 1576      stamp the queue row the receipt belongs to
//   npm run verify:landing -- <pr> --repo <path>   the repo to verify (default: the one this runs in)
//   npm run verify:landing -- <pr> --no-fetch      do not fetch the base first (land:pr has just fetched)
//   npm run verify:landing -- <pr> --timeout 120   per-test-file bound, in seconds (default 120)
//   npm run verify:landing -- <pr> --budget 600    the whole test phase's bound, in seconds (default 600)
//   npm run verify:landing -- <pr> --receipts <d>  write and read receipts here (default: the panel's state dir)
//   npm run verify:landing -- <pr> --pr-json <f>   read the PR record from a file instead of gh (a proof fixture)
//   npm run verify:landing -- <pr> --gh-script <f> run that script instead of `gh` (a stand-in host)
//
// Exit codes: 0 every part of the landing is proved and the receipt is green; 1 the receipt is RED (the reason
// printed, naming the file or the test); 2 nothing could be judged at all (no repo, an unreadable PR record).

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RECEIPT_SCHEMA, isGreen, readReceipts, resolveStateDir, writeReceipt } from "../lib/landing-receipt.js";
import { REPORT_DIR, checkReportVersions } from "./report-landing-version.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHORT = (sha) => String(sha || "").slice(0, 7);

// ---------- what counts as a touched test, and as a touched page ----------

// The suite is one node process per test file (tools/test-changed.mjs says so in its own header), so "the tests it
// touched" is a set of FILES, and a file is run whole. `test/*.test.js` is the shape this repo ships; `.mjs` and the
// e2e `.spec.mjs` are here because a landing can touch one of those and the rule is about the test, not the suffix.
export const TEST_FILE = /^test\/.*\.(test|spec)\.(?:js|mjs|cjs)$/i;
export const REPORT_PAGE = new RegExp(`^${REPORT_DIR}/.*\\.html$`, "i");

export const isTestFile = (p) => TEST_FILE.test(String(p || "").replace(/\\/g, "/"));
export const isReportPage = (p) => REPORT_PAGE.test(String(p || "").replace(/\\/g, "/"));

/** One touched file's verdict: the branch tip's blob and main's blob, compared as shas (absent is a value too). */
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
    pass: num(/^# pass (\d+)$/m, /^\u2139 pass (\d+)$/m),
    fail: num(/^# fail (\d+)$/m, /^\u2139 fail (\d+)$/m),
    cancelled: num(/^# cancelled (\d+)$/m, /^\u2139 cancelled (\d+)$/m),
    skipped: num(/^# skipped (\d+)$/m, /^\u2139 skipped (\d+)$/m),
    todo: num(/^# todo (\d+)$/m, /^\u2139 todo (\d+)$/m),
  };
}

/**
 * THE VERDICT, as a decision over facts, so the whole rule is pinnable without a repository or a network. `pr` is
 * the normalized pull request (see `normalisePr`), `files` are `fileVerdict` results, `tests` are the per-file runs,
 * and `reports` is the scoped report-version read (null when the PR touched no page).
 */
export function landingVerdict({ pr = null, files = [], tests = [], reports = null } = {}) {
  const reds = [];
  const said = (kind, rel, message) => reds.push({ kind, path: rel || null, message });
  if (!pr || !pr.number) said("pr", null, "no pull request could be read, so there is no landing to verify");
  else if (!pr.merged) said("pr", null, `PR #${pr.number} reads ${pr.state || "unknown"}, not MERGED - there is no landing to verify`);
  else if (!pr.mergeCommit) said("pr", null, `PR #${pr.number} reads MERGED but names no merge commit, so nothing on main can be attributed to it`);
  for (const f of files) {
    if (f && f.ok) continue;
    const want = f && f.tip ? `blob ${SHORT(f.tip)}` : "no blob (the PR deleted it)";
    const got = f && f.main ? `blob ${SHORT(f.main)}` : "no blob (absent on main)";
    said("blob", f && f.path, `${f && f.path} is ${got} on origin/main, not the ${want} its branch tip carries`);
  }
  for (const t of tests) {
    if (t && t.ok) continue;
    const rel = t && t.path;
    if (t && t.budget) said("test", rel, `${rel} was NOT RUN: the test budget was spent before it started, so its landing is unproved`);
    else if (t && t.timeout) said("test", rel, `${rel} did not finish inside its ${t.timeoutS}s bound at origin/main, so it is unproved`);
    else if (t && t.ran === false) said("test", rel, `${rel} could not be run at origin/main - ${t.why || "the runner did not start"}`);
    else said("test", rel, `${rel} FAILS at origin/main (${t ? `${t.pass == null ? "?" : t.pass} pass, ${t.fail == null ? "?" : t.fail} fail` : "no counts"})${t && t.why ? ` - ${t.why}` : ""}`);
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

function git(repo, args, { timeout = 60000 } = {}) {
  try {
    return execFileSync("git", ["-C", repo, ...args], {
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

// ---------- (c) the touched tests, in a clean worktree of main ----------

/**
 * A clean detached worktree of `ref`, or an error. `git worktree add` is the only checkout that is both CLEAN and a
 * real repository (the tests here read git), and it is removed by `dropWorktree` in the caller's `finally`.
 */
export function makeWorktree(repo, ref, { parent = null } = {}) {
  const box = parent || mkdtempSync(path.join(os.tmpdir(), "wag-verify-landing-"));
  const dir = path.join(box, "main");
  const made = spawnSync("git", ["-C", repo, "worktree", "add", "--detach", dir, ref], {
    encoding: "utf8",
    timeout: 120000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (made.status !== 0) {
    const why = String((made.stderr || made.stdout || "").trim().split("\n")[0] || "git worktree add failed");
    return { ok: false, dir, box, error: why };
  }
  return { ok: true, dir, box, commit: git(dir, ["rev-parse", "HEAD"]) };
}

export function dropWorktree(repo, made) {
  if (!made || !made.dir) return;
  const removed = spawnSync("git", ["-C", repo, "worktree", "remove", "--force", made.dir], { encoding: "utf8", timeout: 120000 });
  if (removed.status !== 0) {
    try {
      rmSync(made.dir, { recursive: true, force: true });
    } catch {
      /* the prune below is what makes a half-removed tree invisible to git */
    }
    spawnSync("git", ["-C", repo, "worktree", "prune"], { encoding: "utf8", timeout: 60000 });
  }
  // The box this tool made for the worktree goes too: a verification must leave nothing behind, and a folder per
  // landing in the temp directory is exactly the litter this repository files rows about.
  if (made.box && made.box !== made.dir) {
    try {
      rmSync(made.box, { recursive: true, force: true });
    } catch {
      /* a box that could not be removed is empty and named; it is not evidence of anything */
    }
  }
}

/**
 * Run one test file at main. `node --test <file>` is the file's own run (the whole suite is tools/test-changed.mjs's
 * job, never this tool's), with a bound on the child AND on node's own per-test clock, so a wedged file is a red
 * with a name rather than a hang.
 */
export function runTestFile(worktree, rel, { timeoutS = 120 } = {}) {
  const file = path.join(worktree, rel);
  if (!existsSync(file)) {
    return { path: rel, ok: false, ran: false, why: "the file is not in the tree main carries", pass: null, fail: null, ms: 0 };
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

// ---------- (d) the pages, through the tool that owns the rule ----------

/**
 * The report-version verdict for the pages this PR touched, read through tools/report-landing-version.mjs at the
 * merge commit. Never re-implemented: the field, the release tag that first carried the page and the `undeclared`
 * rule are that tool's, and this function only scopes its answer to the pages the PR touched.
 */
export function judgeReports({ repo, pagePaths = [], mergeCommit = null, base = null } = {}) {
  const pages = (pagePaths || []).filter(isReportPage);
  if (!pages.length) return { judged: false, ok: true, pages: [], findings: [], why: "the PR touched no page under docs/reports" };
  if (!mergeCommit) return { judged: true, ok: false, pages, findings: pages.map((p) => ({ path: p, message: `${p} cannot be judged: the PR names no merge commit` })) };
  // The base is the branch the page LANDED ON, not the commit before the merge: the release that carries a page is
  // often tagged at the merge commit or after it, and a base of `mergeCommit^1` stops the first-parent walk one
  // commit too early to see its own tag. `changedPages` then reads an empty range (the merge is an ancestor of the
  // base), so the `undeclared` rule cannot misfire on the pages that landed after this one.
  const read = checkReportVersions({ root: repo, ref: mergeCommit, base: base || `${mergeCommit}^1`, limit: 0 });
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
 * Verify one PR's landing. Synchronous (every step is a bounded child process), so tools/land-pr.mjs can call it at
 * the end of a landing without going async, and every failure is a receipt rather than a throw.
 */
export function verifyLanding({
  pr = null,
  repo = null,
  remote = "origin",
  base = "main",
  fetch = true,
  timeoutS = 120,
  budgetS = 600,
  stateDir = null,
  row = null,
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

  say(`landing-receipt: PR #${number} reads ${record.state || "unknown"}${record.mergeCommit ? ` at ${SHORT(record.mergeCommit)}` : ""}`);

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

  // ---- (a) the merge, and (b) the tip that has to match it ----
  let tip = null;
  if (record.merged) {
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
  }

  const files = [];
  if (record.merged && record.mergeCommit && tip) {
    for (const rel of record.files) files.push(fileVerdict({ path: rel, tip: blobAt(root, tip, rel), main: blobAt(root, record.mergeCommit, rel) }));
  } else if (record.merged && record.mergeCommit) {
    for (const rel of record.files) {
      files.push({ path: rel, tip: null, main: blobAt(root, record.mergeCommit, rel), ok: false, why: "no branch tip to compare with" });
    }
  }

  // ---- (c) the touched tests at main, in a clean worktree ----
  const testFiles = record.files.filter(isTestFile);
  const tests = [];
  let worktree = null;
  if (record.merged && testFiles.length) {
    if (!tip) {
      for (const rel of testFiles) tests.push({ path: rel, ok: false, ran: false, why: "the branch tip is not in this clone, so its test cannot be read as the PR wrote it", pass: null, fail: null });
    } else {
      worktree = makeWorktree(root, baseRef);
      if (!worktree.ok) {
        for (const rel of testFiles) tests.push({ path: rel, ok: false, ran: false, why: `the clean worktree of main could not be cut - ${worktree.error}`, pass: null, fail: null });
      } else {
        const started = Date.now();
        for (const rel of testFiles) {
          const spent = (Date.now() - started) / 1000;
          if (spent >= budgetS) {
            tests.push({ path: rel, ok: false, budget: true, ran: false, pass: null, fail: null, why: `the ${budgetS}s test budget was spent` });
            continue;
          }
          const bound = Math.max(10, Math.min(timeoutS, budgetS - spent));
          say(`landing-receipt: running ${rel} at ${SHORT(worktree.commit)} (bound ${Math.round(bound)}s)`);
          tests.push(runTestFile(worktree.dir, rel, { timeoutS: Math.round(bound) }));
        }
        dropWorktree(root, worktree);
      }
    }
  }

  // ---- (d) the pages, through the rule's own tool ----
  const reports = judgeReports({ repo: root, pagePaths: record.files, mergeCommit: record.mergeCommit, base: baseRef });

  const verdict = landingVerdict({ pr: record, files, tests, reports });
  for (const why of redsEarly) verdict.reds.unshift({ kind: "git", path: null, message: why });
  const ok = verdict.ok && redsEarly.length === 0;

  const receipt = {
    schema: RECEIPT_SCHEMA,
    row: Number(row) > 0 ? Math.trunc(Number(row)) : null,
    pr: number,
    url: record.url,
    state: record.state,
    merge_commit: record.mergeCommit,
    base: `${remote}/${base}`,
    base_commit: mainCommit,
    head: record.head,
    head_commit: tip,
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
  const head = `landing-receipt: PR #${r.pr} ${r.state || "unknown"}${r.merge_commit ? ` at ${SHORT(r.merge_commit)}` : ""}`;
  lines.push(`${head}${r.row ? ` (row ${r.row})` : ""} - ${r.counts.files_ok}/${r.counts.files} files identical, ${r.counts.tests_ok}/${r.counts.tests} tests green at main`);
  const rows = [];
  for (const f of r.files) {
    const verdict = f.ok ? "ok" : "RED";
    rows.push(`  file  ${f.path}  tip ${f.tip ? SHORT(f.tip) : "-"}  main ${f.main ? SHORT(f.main) : "-"}  ${verdict}`);
  }
  for (const t of r.tests) {
    const counts = t.ran === false ? (t.budget ? "not run (budget)" : `not run - ${t.why || "?"}`) : `${t.pass == null ? "?" : t.pass} pass, ${t.fail == null ? "?" : t.fail} fail`;
    rows.push(`  test  ${t.path}  ${counts}  ${t.ok ? "ok" : "RED"}`);
  }
  if (r.reports && r.reports.judged) {
    const claims = r.reports.claims || [];
    for (const c of claims) rows.push(`  page  ${c.path}  claims ${c.claimed}  carried by ${c.real}${c.tag ? ` (${c.tag})` : " (no release yet)"}  ${c.ok ? "ok" : "RED"}`);
    for (const f of r.reports.findings || []) rows.push(`  page  ${f.path}  ${f.kind || "finding"}: ${f.message}  RED`);
  } else if (r.reports) {
    rows.push(`  page  none touched under ${REPORT_DIR} - the report-version rule does not apply`);
  }
  for (const row of rows.slice(0, max)) lines.push(row);
  if (rows.length > max) lines.push(`  ... and ${rows.length - max} more row${rows.length - max === 1 ? "" : "s"} in the receipt`);
  for (const red of r.reds) lines.push(`landing-receipt: RED - ${red.message}`);
  lines.push(
    r.ok
      ? `landing-receipt: GREEN - the merge is on main, every touched blob matches, the touched tests pass at main${r.reports && r.reports.judged ? ", and the touched pages declare the release that carries them" : ""}`
      : `landing-receipt: RED - this landing is not proved; the queue will refuse the row's done until a green receipt exists`,
  );
  lines.push(`landing-receipt: receipt ${result.path || "(not written)"}`);
  return lines;
}

/**
 * THE HOOK tools/land-pr.mjs CALLS. It reports and never fails the landing: the merge cannot be undone, so a red
 * receipt is printed and written, and the run's exit code stays the landing's own. Never throws, for the same reason
 * land-pr's own last-resort handler exists: a fault in the verifier must not turn a completed landing into a trace.
 */
export function landingReceiptStep({
  repo = process.cwd(),
  remote = "origin",
  base = "main",
  pr = null,
  row = null,
  stateDir = null,
  timeoutS = 120,
  budgetS = 600,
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
  "node tools/verify-landing.mjs <pr> [--json] [--row <id>] [--repo <path>] [--base main] [--remote origin]",
  "  Prove a landing the way a second run at main does, and write a receipt the queue can read:",
  "    (a) the PR reads MERGED and names its merge commit;",
  "    (b) every touched file's blob at origin/main is identical to the branch tip's (git rev-parse <ref>:<path>);",
  "    (c) the touched test files pass at origin/main, each run whole in a CLEAN detached worktree of main, bounded;",
  "    (d) every touched page under docs/reports declares the release that carries it",
  "        (tools/report-landing-version.mjs owns that rule; it is called, never re-implemented).",
  "  The receipt goes to <stateDir>/landing-receipts/pr-<n>.json. Exit 0 green, 1 red, 2 nothing could be judged.",
];

function parseArgs(argv) {
  const opt = { pr: null, json: false, row: null, repo: null, base: "main", remote: "origin", fetch: true, timeoutS: 120, budgetS: 600, receipts: null, prJson: null, gh: null, help: false };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = String(argv[i]);
    if (a === "--help" || a === "-h") opt.help = true;
    else if (a === "--json") opt.json = true;
    else if (a === "--no-fetch") opt.fetch = false;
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
  const result = verifyLanding({
    pr: opt.pr,
    repo: opt.repo,
    remote: opt.remote,
    base: opt.base,
    fetch: opt.fetch,
    timeoutS: Number.isFinite(opt.timeoutS) && opt.timeoutS > 0 ? opt.timeoutS : 120,
    budgetS: Number.isFinite(opt.budgetS) && opt.budgetS > 0 ? opt.budgetS : 600,
    stateDir: opt.receipts,
    row: opt.row,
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
