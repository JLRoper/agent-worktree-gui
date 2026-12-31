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
// tree (main moved underneath between the pre-flight and the merge), and the receipt says so. The lander now closes
// that window BEFORE the merge (queue row 1598, bug #13): it re-reads origin/main immediately before merging, and a
// base that moved means a re-align and a SECOND pre-flight on the new base rather than a merge on the first proof.
// That is why a pre-flight names the base IT rebased onto (`base_commit`) and never an earlier run's.
//
// A REPEATED CHECK IS FREE: a receipt carries the tested tree and the blob of every touched test file, so a later run
// whose content matches reuses the counts instead of starting a process. `npm run verify:landing -- <pr>` twice in a
// row costs one test run and then nothing.
//
// WHAT COUNTS AS A TEST, AND WHAT RUNS IT (queue rows 1577, 1585 and 1588). A touched file is a test when it is a
// `.<test|spec>.<ext>` file anywhere (js, mjs, cjs, and TypeScript's ts/tsx/mts/cts), a `test-*.<ext>` script anywhere,
// or any script under test/ or tests/. Each run NAMES its file, the runner, the convention that matched and the RULE
// THAT CHOSE THE RUNNER, so a receipt answers "what ran this and why does it count" and not only the binary ok/RED. A
// TypeScript file is run by the runner the repository already declares for it - the program of the nearest
// package.json script that names the file, its directory, or a glob whose EXPANSION lists it (`tsx --test`,
// `vitest run`, `node --test --import tsx`, ...) - because node's own runner only strips the types: it does not
// resolve what a repository's loader resolves, and on CITDEV/sales-territory-poc PR 13 a directory import read RED
// here while the repository's `tsx --test` read it green.
//
// A GLOB IS EXPANDED, NOT GUESSED (queue row 1588). PR 14 of that repository declares every api-server service test
// with `"../artifacts/api-server/src/services/*.test.ts"` in a sibling `scripts/package.json`; the matcher's regex
// refused any path that began with `..`, so the glob covered none of the fifteen files it lists, google-keys.test.ts
// fell back to `node --test`, and its extensionless TypeScript import read `ERR_MODULE_NOT_FOUND` - a runner mismatch
// printed as a broken test. The expansion runs against the tree before coverage is decided, and the receipt prints the
// script's own text, the files its glob expanded to, how many, and the rule that chose it (`runner_script_text`,
// `runner_glob`, `glob_expansions`). A bare `test`/`test:*` script that runs a runner and names no file is the
// repository's runner for a file no glob lists, recorded as `names: "suite"`. An unresolved module import under the
// FALLBACK runner is still RED, but it is recorded as `failure_kind: "runner"` and the receipt says the file is
// unproved rather than broken - never a pass, and never a broken test that was not broken.
//
// `node --test` is the fallback only when the repository declares nothing, and that file's record says
// `runner_fallback: true`; a declared runner this tree does not carry is RED with the script named, never replaced
// quietly. Node's runner cannot transform JSX, so a .tsx test with no declared runner is named and RED, not skipped.
// The throwaway tree carries the commit's content and LINKS the checkout's installed node_modules into it, because
// dependencies are not content and a test that imports a package cannot run in a tree that has none.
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
//     (b) every touched file's blob at the MERGE COMMIT is identical to the blob the PRE-FLIGHT VERIFIED, compared as
//         blob shas - `git rev-parse <ref>:<path>` - never as a diff summary. The left-hand blob is carried in the
//         receipt as CONTENT (content-addressed), never as a remembered commit: a linear-history landing rebases, so
//         the tested commit has a new sha or does not exist in this clone at all, and a proof that reads it back by
//         sha reds work that is intact (bug 21, PR #1705). When the blobs differ because a PARALLEL LANDING touched
//         the same file, the PR's own change is proved present by applying its diff onto the merge parent (a
//         three-way apply); that is a resolution, it reads green, and the receipt NAMES the file and the landing. A
//         change the merge really dropped is RED, and the sentence names the file and the landing too. A parallel
//         landing that touched OTHER files changes none of the PR's blobs and is not a failure at all. The right-hand
//         side is the merge commit's own tree, never the moving origin/main tip, so a render that lands afterwards
//         cannot redden an older landing; and the paths the landing writes itself (CHANGELOG.md, package.json's
//         version line) are EXCLUDED BY NAME and written into the receipt's `excluded` array with their reason and
//         both blobs (queue row 1573 - a branch's copy of those two can never be the copy the merge keeps);
//     (d) every touched page under docs/reports is judged by tools/report-landing-version.mjs itself, scoped to the
//         pages this PR touched;
//     (c) the tests are the pre-flight's, reused when the merge carries the tested tree; a re-run at main happens
//         only when it does not, and the receipt names the reason.
//
// WHAT IT WRITES. One JSON receipt per PR AND REPOSITORY under the panel's state directory,
// `<stateDir>/landing-receipts/pr-<n>-<owner>-<repo>.json` (lib/landing-receipt.js owns the path and the reading),
// carrying the row id, the repository and PR, the merge commit, the tested sha and tree, the per-file blob verdict,
// the per-test counts (and whether they were reused), the report-version verdict - including the mode it was judged
// in and the sentence saying why - and the timestamps. The repository is part of the key because two repositories'
// PR 79 shared one file and a green in one could be read back as covering the other (row 1563); a run whose
// repository cannot be read still writes `pr-<n>.json`, and a legacy receipt is read when its url names the same
// repository. The receipt is the artifact: a red receipt is a red landing even though the merge succeeded, and it
// names the file or the test that is red.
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
//   npm run verify:landing -- <pr> --repo <path>   the repo to verify AND the checkout the PR is read in (default: the one this runs in)
//   npm run verify:landing -- <pr> --repo-key <o/r> the repository the receipt is keyed by and the PR is read from (default: the PR's url, then origin)
//   npm run verify:landing -- <pr> --no-fetch      do not fetch the base first
//   npm run verify:landing -- <pr> --timeout 600   per-test-file bound, in seconds (default 600)
//   npm run verify:landing -- <pr> --budget 900    the whole test phase's bound, in seconds (default 900)
//   npm run verify:landing -- <pr> --receipts <d>  write and read receipts here (default: the panel's state dir)
//   npm run verify:landing -- <pr> --pr-json <f>   read the PR record from a file instead of a host (the recipe is in --help)
//   npm run verify:landing -- <pr> --pr-source bitbucket
//                                                  read a Sefl Bitbucket PR natively (BITBUCKET_SEFL_TOKEN, Bearer)
//   npm run verify:landing -- <pr> --gh-script <f> run that script instead of `gh` (a stand-in host)
//   npm run verify:landing -- <pr> --no-release-line
//                                                  judge the pages in a repository whose docs carry no release line
//
// Exit codes: 0 every part of the phase proved and the receipt is green; 1 the receipt is RED (the reason printed,
// naming the file or the test); 2 nothing could be judged at all (no repo, an unreadable PR record).

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LANDING_OWNED_PATHS, RECEIPT_SCHEMA, landingOwnedWhy, normaliseRepoName, readReceipt, readReceipts, repoKeyOfTree, repoKeyOfUrl, resolveStateDir, sameRepo, writeReceipt } from "../lib/landing-receipt.js";
import { BOX_RECORD_KIND, boxOwnerStatus } from "./landing-scratch-owner.mjs";
import { VERIFY_BOX_FAMILY, boxRoots, ownScratch, scratchInventory, shortRoot } from "./landing-own-scratch.mjs";
import { REPORT_DIR, checkReportVersions } from "./report-landing-version.mjs";

const SHORT = (sha) => String(sha || "").slice(0, 7);

// A duration a reader can compare at a glance (queue row 1768): milliseconds for a git read, seconds for a phase, and
// minutes only when a phase is really minutes - which is the whole point of printing it.
const timeWords = (ms) => {
  const n = Math.max(0, Number(ms) || 0);
  if (n < 1000) return `${Math.round(n)} ms`;
  if (n < 60_000) return `${(n / 1000).toFixed(1)} s`;
  return `${Math.floor(n / 60_000)}m ${Math.round((n % 60_000) / 1000)}s`;
};
const lines = (text) => String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);

// THE PER-FILE TEST BOUND, AND WHY IT IS 600 AND NOT 300 (queue row 1573).
//
// Measured on this host: a bare `git --version` costs 265 to 1615 ms and `node -e 0` 212 to 470 ms, so a test file that
// builds a few throwaway repositories and drives a tool through the CLI costs 200 to 300 s. test/report-landing-version
// .test.js measured 209.7 s for 24 tests and test/verify-landing.test.js 297 s for 21 - a 300 s bound sat exactly on
// that edge, and it read two landings RED for "did not finish inside 300s" while every test in them passed (PR #1669,
// PR #1672). The repository's own suite already runs each file with `--test-timeout=600000` (npm run test:full), so 600
// is this repo's own number for one test file rather than a looser one invented here; `budgetS` (900) is still the
// ceiling for the whole phase, so a wedged file cannot spend more than the phase was always allowed.
export const TEST_BOUND_S = 600;

// ---------- what counts as a touched test, and as a touched page ----------

// The suite is one node process per test file (tools/test-changed.mjs says so in its own header), so "the tests it
// touched" is a set of FILES, and a file is run whole. THREE SHAPES, BECAUSE THIS REPO FAMILY USES ALL THREE (queue row
// 1577 widened it from two):
//   1. a `.<test|spec>.<ext>` file ANYWHERE, for every extension this tool can run - js, mjs, cjs, and now TypeScript:
//      a `.test.ts` is how `CITDEV/sales-territory-poc` names its unit tests
//      (`artifacts/territory-planner/src/lib/google-keys-view.test.ts`), and the js/mjs/cjs-only rule counted it as a
//      plain file, so the receipt said "the PR touched no test file" and proved nothing about it;
//   2. a `test-*.<ext>` SCRIPT anywhere, because a second convention in the same repository names its end-to-end tests
//      by prefix (`scripts/test-load-real-territory.mjs` is a test-*.mjs and not a *.test.mjs, so the suffix rule
//      cannot see it either);
//   3. ANY script under a `test/` or `tests/` directory, because a test there need not carry the suffix. The old rule
//      demanded both `^test/` and the suffix, so a test in `tools/` or `scripts/` was never run.
export const TEST_EXTENSIONS = ["js", "mjs", "cjs", "jsx", "ts", "tsx", "mts", "cts"];
const TEST_EXT = TEST_EXTENSIONS.join("|");
export const TEST_FILE = new RegExp(
  `(?:^|\\/)(?:test|tests)\\/[^]*\\.(?:${TEST_EXT})$` +
    `|(?:^|\\/)[^/]+\\.(?:test|spec)\\.(?:${TEST_EXT})$` +
    `|(?:^|\\/)test-[^/]+\\.(?:${TEST_EXT})$`,
  "i",
);
export const REPORT_PAGE = new RegExp(`^${REPORT_DIR}/.*\\.html$`, "i");

export const isTestFile = (p) => TEST_FILE.test(String(p || "").replace(/\\/g, "/"));
export const isReportPage = (p) => REPORT_PAGE.test(String(p || "").replace(/\\/g, "/"));

/**
 * THE CONVENTIONS, as sentences a receipt can print beside the matcher it used. Kept next to the regular expression
 * so a rule added there is a line added here, and the "no test file" sentence names every shape that was looked for
 * instead of leaving a reader to guess (queue row 1577).
 */
export const TEST_CONVENTIONS = [
  `.<test|spec>.<${TEST_EXT}> anywhere`,
  `test-*.<${TEST_EXT}> anywhere`,
  `any script under test/ or tests/`,
];

/**
 * THE RUNNER A MATCHED FILE WILL BE RUN WITH, AND WHY IT WAS CHOSEN (queue row 1577). `node --test <file>` is this
 * tool's one runner - the whole suite is tools/test-changed.mjs's job, never this tool's - and it runs JavaScript
 * directly and TypeScript by STRIPPING THE TYPES (node >= 22.6, on by default >= 23.6; `process.features.typescript`
 * says whether this node can). It cannot transform JSX, so a `.jsx`/`.tsx` test is NAMED AND RED rather than quietly
 * skipped: the receipt must say the file needs the repository's own runner, because "not run" is never green.
 */
export function runnerFor(rel) {
  const ext = /\.([a-z0-9]+)$/i.exec(String(rel || "").replace(/\\/g, "/"));
  const e = ext ? ext[1].toLowerCase() : "";
  if (e === "jsx" || e === "tsx") {
    return { runner: null, runner_why: `node's test runner does not transform JSX, so a .${e} test needs the repository's own runner` };
  }
  if (e === "ts" || e === "mts" || e === "cts") {
    if (!process.features || !process.features.typescript) {
      return { runner: null, runner_why: `this node (${process.version}) does not strip TypeScript types, so a .${e} test cannot be run here` };
    }
    return { runner: "node --test", runner_why: `node strips the TypeScript types itself (node ${process.version})` };
  }
  return { runner: "node --test", runner_why: `node runs .${e} directly` };
}

// ---------- THE RUNNER THE REPOSITORY DECLARES (queue row 1585) ----------
//
// WHY THIS IS HERE. `node --test` can run a TypeScript file by STRIPPING ITS TYPES, and that is all it does: it does
// not resolve the way the repository's own loader does. Measured on CITDEV/sales-territory-poc PR 13, the receipt ran
// `sales-territory-POC-stage-1/artifacts/api-server/src/routes/accounts-import.test.ts` here and read RED with
// `Error [ERR_UNSUPPORTED_DIR_IMPORT]` - the test imports `.../lib/db/src/schema`, a DIRECTORY, and node's ESM
// resolver refuses a directory import - while the SAME file under the repository's own runner (`tsx --test`, the
// program its `scripts/package.json` script `test:services` names it with) reads 1 test, 1 pass, 0 fail. Row 1577
// taught the matcher to FIND a TypeScript test; this row is the other half: the matcher must run it the way the
// repository already declares, or its red says nothing about the branch.
//
// THE RULE, AND WHY IT IS READ FROM package.json. A matched file that needs a transform (ts, mts, cts, tsx, jsx) is
// run by the runner the repository already declares for it: the nearest package.json whose SCRIPT names the file (or
// a glob that matches it), else one that names its directory. The script's own program and leading flags are kept -
// `tsx --test`, `vitest run`, `node --test --import tsx`, `jest`, `mocha` - and the file is appended, so the run is
// the repository's own shape. A workspace script often lives in a SIBLING directory (`scripts/package.json` naming
// `../artifacts/api-server/src/routes/accounts-import.test.ts`), so after the file's own ancestors the whole
// repository is searched, shallow first, and only a script that names this file or its directory counts.
//
// THE FALLBACK IS RECORDED, NEVER HIDDEN. `node --test` is used only when the repository declares nothing, and then
// the test record carries `runner_fallback: true` plus the sentence that chose it, so a green can never read as the
// repository's own run. A DECLARED RUNNER THAT IS NOT INSTALLED IS RED with the script named - the repository asked
// for a runner this tree does not carry, and a file it cannot load is unproved, not green.

/** Extensions node's `--test` can only run by stripping types or cannot run at all: the ones a repository's own
 *  runner wins for, because that runner may resolve what node's resolver refuses. */
const DECLARED_RUNNER_EXTENSIONS = new Set(["ts", "mts", "cts", "tsx", "jsx"]);

const extOf = (rel) => {
  const m = /\.([a-z0-9]+)$/i.exec(String(rel || "").replace(/\\/g, "/"));
  return m ? m[1].toLowerCase() : "";
};

const samePath = (a, b) => {
  const na = path.resolve(a);
  const nb = path.resolve(b);
  return process.platform === "win32" ? na.toLowerCase() === nb.toLowerCase() : na === nb;
};

/** Is `child` inside `parent`, or the same directory? */
function insideOrSame(parent, child) {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** A glob as a path pattern, with `**` crossing directories (and matching NONE of them, as a globstar does) and `*`
 *  staying inside one. */
function globToRegExp(glob) {
  let out = "^";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        out += "(?:[^/]+/)*";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (ch === "*") out += "[^/]*";
    else if (ch === "?") out += "[^/]";
    else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${out}$`, "i");
}

/** One command line's tokens, quotes removed: `tsx --test "a/*.test.ts" b.ts` -> 4 tokens. */
function commandTokens(text) {
  const out = [];
  let cur = "";
  let quote = null;
  let started = false;
  for (const ch of String(text || "")) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur || started) out.push(cur);
      cur = "";
      started = false;
      continue;
    }
    cur += ch;
    started = true;
  }
  if (cur || started) out.push(cur);
  return out;
}

/** A script split into its shell segments, so `pnpm build && tsx --test a.ts` is judged by the segment that names the file. */
function commandSegments(text) {
  const segs = [];
  let cur = "";
  let quote = null;
  const flush = () => {
    const tokens = commandTokens(cur);
    if (tokens.length) segs.push(tokens);
    cur = "";
  };
  const src = String(text || "");
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "&" || ch === "|" || ch === ";") {
      flush();
      if ((ch === "&" && src[i + 1] === "&") || (ch === "|" && src[i + 1] === "|")) i += 1;
      continue;
    }
    cur += ch;
  }
  flush();
  return segs;
}

/** A token that names a path or a glob rather than a flag, a runner name or `VAR=value`: the shape a script's
 *  arguments use when they name the tests to run (`../src/*.test.ts`, `apps/api/src/a.test.ts`, `--test` is not one). */
function looksLikePathToken(token) {
  const t = String(token || "");
  if (!t || t.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) return false;
  if (/[*?]/.test(t) || t.includes("/") || t.includes("\\")) return true;
  return /\.(?:js|mjs|cjs|jsx|ts|tsx|mts|cts)$/i.test(t);
}

/**
 * THE GLOB A SCRIPT'S ARGUMENTS CARRY, EXPANDED AGAINST THE TREE (queue row 1588).
 *
 * WHY AN EXPANSION AND NOT A REGULAR EXPRESSION OVER THE FILE'S PATH. Row 1577 matched a glob by regex, and its guard
 * refused any file whose path from the package.json started with `..` - so the one script that actually declares
 * CITDEV/sales-territory-poc's api-server tests, `scripts/package.json`'s `test:services`
 * (`tsx --test "../artifacts/api-server/src/services/*.test.ts" ...`), named the two files it lists LITERALLY and
 * covered none of the files its glob covers: `google-keys.test.ts` fell back to `node --test` and read
 * `ERR_MODULE_NOT_FOUND` for an extensionless TypeScript import - a red about the runner, printed as a broken test.
 *
 * WHAT IT ANSWERS: every file the glob actually lists in THIS tree, relative to the repository root, the sentence
 * naming the rule the expansion used, and the count. `base` is the directory the walk started in (the glob's static
 * prefix), `truncated` says the walk hit its bound, and `error` says why a glob could not be expanded at all - in that
 * case the caller falls back to the regex, and the record says the expansion failed rather than pretending it matched.
 */
export function expandGlobToken(token, pkgDir, root) {
  const t = String(token || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (!t || !/[*?]/.test(t)) return null;
  const stop = path.resolve(root);
  const before = t.slice(0, t.search(/[*?]/));
  const prefix = before.slice(0, before.lastIndexOf("/") + 1);
  const baseDir = path.resolve(pkgDir, prefix || ".");
  const rel = (abs) => path.relative(stop, abs).replace(/\\/g, "/") || ".";
  const out = { token: t, base: rel(baseDir), files: [], count: 0, truncated: false, error: null };
  if (!existsSync(baseDir)) {
    out.error = `its base ${out.base} does not exist in the tree`;
    return out;
  }
  if (!insideOrSame(stop, baseDir)) {
    out.error = `its base ${out.base} is outside the tree`;
    return out;
  }
  const re = globToRegExp(t);
  // BOUNDED: a `**` glob at the repository root must not read a whole installed tree, and a receipt never needs the
  // four-thousandth match to decide coverage. The bound is named in the record when it is hit.
  const MAX_FILES = 2000;
  const MAX_DEPTH = 12;
  const walk = (dir, depth) => {
    if (out.files.length >= MAX_FILES) {
      out.truncated = true;
      return;
    }
    if (depth > MAX_DEPTH) {
      out.truncated = true;
      return;
    }
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!WALK_SKIP.has(e.name)) walk(abs, depth + 1);
        continue;
      }
      if (!e.isFile()) continue;
      const fromPkg = path.relative(pkgDir, abs).replace(/\\/g, "/");
      if (re.test(fromPkg)) out.files.push(rel(abs));
    }
  };
  walk(baseDir, 0);
  out.files.sort();
  out.count = out.files.length;
  return out;
}

/** One expansion per (package.json, glob) for a whole scan: a receipt asks the same script about file after file, and
 *  the walk is the expensive part. */
function cachedExpansion(ctx, token, pkgDir) {
  const key = `${pkgDir}\u0000${token}`;
  if (ctx.expansions.has(key)) return ctx.expansions.get(key);
  const made = expandGlobToken(token, pkgDir, ctx.root);
  ctx.expansions.set(key, made);
  return made;
}

/**
 * Does one token NAME this file, or its directory? `{names: "file"|"directory", glob}` when it does, null otherwise.
 * Flags, `VAR=value` prefixes and every other token are null: a script that names the whole repository with
 * `**\/*.test.ts` names no particular file.
 *
 * A GLOB IS EXPANDED BEFORE COVERAGE IS DECIDED (queue row 1588), never only matched by regex: the expansion is what
 * the shell the repository runs would give the runner, so a lagging regex can neither invent a coverage nor lose one.
 * When the expansion cannot run (its base is missing or outside the tree) the regex is the fallback and the caller's
 * record carries the expansion's own `error`, so a reader can see which rule decided.
 */
function tokenNamesFile(token, pkgDir, fileAbs, ctx = null) {
  const t = String(token || "").replace(/\\/g, "/");
  if (!t || t.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) return null;
  const normalised = t.replace(/^\.\//, "");
  if (!/[*?]/.test(normalised)) {
    const abs = path.resolve(pkgDir, normalised);
    if (samePath(abs, fileAbs)) return { names: "file", glob: null };
    if (samePath(abs, path.dirname(fileAbs))) return { names: "directory", glob: null };
    return null;
  }
  const expansion = ctx ? cachedExpansion(ctx, normalised, pkgDir) : null;
  const covered = expansion && !expansion.error
    ? expansion.files.some((one) => samePath(path.resolve(ctx.root, one), fileAbs))
    // A glob names this file only when it MATCHES it: `src/*.test.js` does not name a `.test.ts` beside it. The
    // relative path keeps its `..`, because a sibling workspace script names a file above its own directory.
    : globToRegExp(normalised).test(path.relative(path.resolve(pkgDir), fileAbs).replace(/\\/g, "/"));
  if (!covered) return null;
  return { names: "file", glob: expansion };
}

/**
 * The runner one shell segment runs the file WITH, or null when the segment runs no test runner. The program and its
 * leading flags are kept and the file is appended by the caller; `node --test` and `tsx --test` also get node's own
 * per-test clock. `pnpm/npm/yarn exec|dlx` and `npx` are peeled away - they are how a script REACHES its runner, not
 * the runner - while `pnpm run <script>` is not peeled: that runs another script, not this file.
 */
function runnerFromSegment(segment) {
  if (!Array.isArray(segment) || !segment.length) return null;
  let toks = segment.slice();
  for (;;) {
    const t = String(toks[0] || "");
    if (!t) return null;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) {
      toks = toks.slice(1);
      continue;
    }
    if (t === "cross-env" || t === "env") {
      toks = toks.slice(1);
      while (toks.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(toks[0]) || String(toks[0]).startsWith("-"))) toks = toks.slice(1);
      continue;
    }
    if (t === "npx" || t === "bunx") {
      toks = toks.slice(1);
      while (toks.length && String(toks[0]).startsWith("-")) toks = toks.slice(1);
      continue;
    }
    if (t === "pnpm" || t === "npm" || t === "yarn" || t === "bun") {
      const at = toks.findIndex((x) => x === "exec" || x === "dlx");
      if (at < 0) return null;
      toks = toks.slice(at + 1);
      while (toks.length && (String(toks[0]).startsWith("-") || toks[0] === "--")) toks = toks.slice(1);
      continue;
    }
    break;
  }
  const program = path.basename(String(toks[0] || "")).replace(/\.(cmd|exe|ps1)$/i, "").toLowerCase();
  const rest = toks.slice(1);
  const takeFlags = (allowed) => {
    const flags = [];
    for (let i = 0; i < rest.length; i += 1) {
      const a = String(rest[i]);
      if (!a.startsWith("-")) break;
      if (a === "--test") {
        if (!flags.includes("--test")) flags.unshift("--test");
        continue;
      }
      const takesValue = allowed.value.includes(a);
      if (takesValue) {
        flags.push(a, String(rest[i + 1] || ""));
        i += 1;
        continue;
      }
      if (allowed.flag.some((re) => re.test(a))) {
        flags.push(a);
        continue;
      }
      break;
    }
    return flags;
  };
  if (program === "node") {
    const flags = takeFlags({ value: ["--import", "--loader", "--conditions", "--require"], flag: [/^--(experimental-|no-|enable-|preserve-|input-type)/] });
    if (!flags.includes("--test")) return null;
    const usesTsx = flags.some((a) => /tsx/i.test(a));
    return { runner: usesTsx ? "node --test via tsx" : "node --test", program, args: flags, nodeFlavored: true };
  }
  if (program === "tsx") {
    const flags = takeFlags({ value: ["--tsconfig", "--import", "--require"], flag: [/^--(no-|experimental-)/] });
    if (!flags.includes("--test")) return null;
    return { runner: "tsx --test", program, args: flags, nodeFlavored: true };
  }
  if (program === "vitest") return { runner: "vitest run", program, args: ["run"], nodeFlavored: false };
  if (program === "jest") return { runner: "jest --ci", program, args: ["--ci"], nodeFlavored: false };
  if (program === "mocha") return { runner: "mocha", program, args: [], nodeFlavored: false };
  return null;
}

/**
 * The executable for a runner program, with the argv prefix that reaches its CLI. `node` is this process's own
 * binary; anything else is resolved through the `node_modules` of the package.json that declared it, then every
 * directory above it up to the tree root, by the package's own `bin` entry - never a shell shim, so a path with a
 * space in it cannot split the command. A program this tree does not carry is an ERROR, never a silent fallback.
 */
function resolveRunnerExec(program, fromDir, root) {
  if (program === "node") return { exec: process.execPath, prefix: [] };
  const stop = path.resolve(root);
  const dirs = [];
  let at = path.resolve(fromDir);
  for (;;) {
    dirs.push(at);
    if (samePath(at, stop)) break;
    const up = path.dirname(at);
    if (up === at || !insideOrSame(stop, up)) break;
    at = up;
  }
  if (!dirs.some((d) => samePath(d, stop))) dirs.push(stop);
  for (const dir of dirs) {
    const home = path.join(dir, "node_modules", program);
    try {
      const pkg = JSON.parse(readFileSync(path.join(home, "package.json"), "utf8"));
      const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin && (pkg.bin[program] || Object.values(pkg.bin)[0]);
      if (!bin) continue;
      const entry = path.join(home, String(bin).replace(/^\.\//, ""));
      if (existsSync(entry)) return { exec: process.execPath, prefix: [entry], from: dir };
    } catch {
      /* not installed here; the next directory up may carry it */
    }
  }
  return { exec: null, error: `${program} is not installed under ${path.relative(stop, path.resolve(fromDir)).replace(/\\/g, "/") || "."} or any directory above it, so the runner the repository declares cannot be started` };
}

/**
 * The package.json files that could declare this file's runner, in the order they are judged: the file's own
 * ancestors nearest first (that is what "nearest package.json" means), then the rest of the repository shallow first,
 * because a workspace keeps its scripts in a sibling directory. `node_modules`, `.git` and the rest of `WALK_SKIP` are
 * never walked into, so the links row 1577 puts in a throwaway tree cannot make this scan leave the tree.
 */
function packageJsonCandidates(root, rel) {
  const stop = path.resolve(root);
  const out = [];
  const seen = new Set();
  const add = (dir) => {
    const abs = path.resolve(dir);
    const key = process.platform === "win32" ? abs.toLowerCase() : abs;
    if (seen.has(key)) return;
    if (!existsSync(path.join(abs, "package.json"))) return;
    seen.add(key);
    out.push(abs);
  };
  let at = path.dirname(path.join(stop, ...String(rel || "").split("/")));
  for (;;) {
    add(at);
    if (samePath(at, stop)) break;
    const up = path.dirname(at);
    if (up === at || !insideOrSame(stop, up)) break;
    at = up;
  }
  const extra = [];
  const walk = (dir, depth) => {
    if (depth > 6 || extra.length >= 200) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => e.isFile() && e.name === "package.json")) extra.push({ dir, depth });
    for (const e of entries) {
      if (!e.isDirectory() || e.isSymbolicLink()) continue;
      if (WALK_SKIP.has(e.name) || e.name === "node_modules") continue;
      walk(path.join(dir, e.name), depth + 1);
    }
  };
  walk(stop, 0);
  extra.sort((a, b) => a.depth - b.depth || a.dir.length - b.dir.length || a.dir.localeCompare(b.dir));
  for (const one of extra) add(one.dir);
  return out;
}

/** A command collapsed to one line for a sentence, whitespace runs kept as they were but newlines removed. */
const oneLine = (text) => String(text || "").replace(/\s+/g, " ").trim();

/** The glob record a receipt prints: the token, the files it expanded to, the count, and the rule that used it. */
function globRecord(glob, { where, script }) {
  if (!glob) return null;
  const shown = (glob.files || []).slice(0, 20);
  const more = Math.max(0, (glob.count || 0) - shown.length);
  return {
    token: glob.token,
    base: glob.base,
    matched_count: glob.count || 0,
    matched: shown,
    matched_more: more,
    truncated: Boolean(glob.truncated),
    error: glob.error || null,
    rule: glob.error
      ? `the glob "${glob.token}" in ${where} script "${script}" could not be expanded (${glob.error}), so the file's own path was matched against the pattern itself`
      : `the glob "${glob.token}" in ${where} script "${script}" expanded to ${glob.count} file${glob.count === 1 ? "" : "s"} under ${glob.base}, and this file is one of them`,
  };
}

/**
 * THE RUNNER THE REPOSITORY DECLARES FOR `rel`, or `{runner: null, notes}` when it declares none. The shape is the
 * plan `runTestFile` runs: `{runner, program, args, exec, error, package, script, names, text, glob}`. A script that
 * names the file but runs no test runner (a build step, a self-running script) is kept in `notes`, so the fallback
 * sentence can say the repository speaks about the file without naming a runner for it.
 *
 * THREE WAYS A SCRIPT CAN DECLARE THE FILE, AND THE ORDER THEY WIN IN (queue rows 1585 and 1588):
 *   1. `names: "file"` - a literal path equal to the file, or a GLOB THAT EXPANDS TO IT. A literal is preferred over
 *      a glob in the same command because it is the more specific claim, and the glob's record is still carried;
 *   2. `names: "directory"` - a token that is the file's own directory, which the runner then discovers in;
 *   3. `names: "suite"` - a bare `test` or `test:*` script (`tsx --test`, `vitest run`, `node --test --import tsx`)
 *      that runs a test runner and NAMES NO FILE AT ALL. It is the repository's own runner for a file no glob lists,
 *      and the receipt says so in those words, so it can never read as a script that named this file.
 */
export function declaredRunnerFor({ worktree = null, rel = null } = {}) {
  const notes = [];
  if (!worktree || !rel) return { runner: null, notes };
  const root = path.resolve(worktree);
  const fileAbs = path.join(root, ...String(rel).split("/"));
  // One expansion per glob per package.json: the walk is the expensive part, and a receipt asks the same script
  // about file after file.
  const ctx = { root, expansions: new Map() };
  for (const pkgDir of packageJsonCandidates(root, rel)) {
    let scripts;
    try {
      scripts = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8")).scripts;
    } catch {
      continue;
    }
    if (!scripts || typeof scripts !== "object") continue;
    const pkgRel = path.relative(root, pkgDir).replace(/\\/g, "/") || ".";
    const hits = { file: [], directory: [], suite: [] };
    for (const [name, command] of Object.entries(scripts)) {
      if (typeof command !== "string") continue;
      let hit = null;
      let suite = null;
      for (const segment of commandSegments(command)) {
        const run = runnerFromSegment(segment);
        // Every token is read, not only the first that names the file: a script may reach the file by a glob and by a
        // literal path in the same command, and the more specific claim is the one that wins.
        let named = null;
        // A literal path is the most specific claim a command can make, a glob the next, a directory the least: the
        // strongest one found in this segment wins, whatever order the tokens appear in.
        const rank = { directory: 0, glob: 1, literal: 2 };
        for (const token of segment) {
          const names = tokenNamesFile(token, pkgDir, fileAbs, ctx);
          if (!names) continue;
          const via = names.names === "directory" ? "directory" : names.glob ? "glob" : "literal";
          if (!named || rank[via] > rank[named.via]) named = { ...names, via };
          if (named.via === "literal") break;
        }
        if (named) {
          if (run) {
            hit = { ...run, names: named.names, via: named.via, glob: named.glob };
            break;
          }
          notes.push({ package: pkgRel, script: name, names: named.names });
          continue;
        }
        // A BARE TEST SCRIPT (queue row 1588): it starts with `test` and its runner reaches no file in this segment
        // - no path, no glob - so its runner is the repository's choice for the whole suite, and this file is run by
        // it too. A script that names OTHER files (a per-area `test:security-fast`) is not bare and is not used here.
        if (run && !suite && /^test(:|$)/i.test(name) && !segment.some(looksLikePathToken)) {
          suite = { ...run, names: "suite", via: "suite", glob: null };
        }
      }
      if (hit) hits[hit.names].push({ ...hit, script: name, package: pkgRel, pkgDir, text: command });
      else if (suite) hits.suite.push({ ...suite, script: name, package: pkgRel, pkgDir, text: command });
    }
    const pick = hits.file[0] || hits.directory[0] || hits.suite[0];
    if (!pick) continue;
    const resolved = resolveRunnerExec(pick.program, pick.pkgDir, root);
    return {
      runner: pick.runner,
      program: pick.program,
      args: [...(resolved.prefix || []), ...(pick.args || [])],
      exec: resolved.exec || null,
      error: resolved.error || null,
      package: pick.package,
      script: pick.script,
      names: pick.names,
      via: pick.via,
      text: pick.text,
      glob: pick.glob || null,
      notes,
    };
  }
  return { runner: null, notes };
}

/**
 * THE PLAN FOR ONE MATCHED FILE: which runner will run it, why that runner, and - when no repository runner was
 * declared - the recorded fallback. `runner_rule` is a full sentence a receipt can print; `runner_fallback` is true
 * only when a file that needed a declared runner was run by `node --test` because the repository declared none.
 * `runner_script_text` is the script's own command and `runner_glob` the expansion that covered the file (queue row
 * 1588), so a reader sees WHAT the repository runs and WHICH files its glob lists, not only a runner's name.
 */
export function runnerPlan({ worktree = null, rel = null, match = null } = {}) {
  const m = match || testFileMatch(rel) || { path: rel, convention: null, ...runnerFor(rel) };
  const needsDeclared = DECLARED_RUNNER_EXTENSIONS.has(extOf(rel));
  const base = { matched: m.convention || null, runner_fallback: false, runner_declared_by: null, runner_script_text: null, runner_glob: null };
  const declared = worktree && needsDeclared ? declaredRunnerFor({ worktree, rel }) : null;
  if (declared && declared.runner) {
    const where = declared.package === "." ? "package.json" : `${declared.package}/package.json`;
    const glob = globRecord(declared.glob, { where, script: declared.script });
    const text = oneLine(declared.text);
    let rule;
    if (declared.via === "suite") {
      rule = `the repository declares it: ${where} script "${declared.script}" = ${text} runs ${declared.runner} and names no file at all, so that runner is the repository's own for this file - a suite script, not a glob and not a file match`;
    } else if (glob) {
      rule = `the repository declares it: ${where} script "${declared.script}" = ${text}; ${glob.rule}, so the script runs ${declared.runner}`;
    } else {
      rule = `the repository declares it: ${where} script "${declared.script}" names ${declared.names === "file" ? "this file" : "its directory"} and runs ${declared.runner}`;
    }
    return {
      ...base,
      runner: declared.runner,
      runner_why: `the repository's own runner, read from ${where} script "${declared.script}"`,
      runner_rule: rule,
      runner_script_text: declared.text,
      runner_glob: glob,
      runner_declared_by: {
        package: declared.package,
        script: declared.script,
        names: declared.names,
        via: declared.via,
        script_text: declared.text,
        glob: glob ? { token: glob.token, matched_count: glob.matched_count } : null,
      },
      exec: declared.exec,
      args: declared.args,
      nodeFlavored: Boolean(declared.nodeFlavored),
      error: declared.error,
    };
  }
  const fb = runnerFor(rel);
  const named = (declared && declared.notes) || [];
  const spoke = named.length ? ` (${named[0].package === "." ? "package.json" : `${named[0].package}/package.json`} script "${named[0].script}" names it, but runs no test runner)` : "";
  let rule;
  if (!needsDeclared) rule = `the file's own run under ${fb.runner}`;
  else if (fb.runner) rule = `the repository declares no runner for this file${spoke}, so node --test runs it - a FALLBACK, not the repository's runner`;
  else rule = `the repository declares no runner for this file${spoke}, and node --test cannot run it: ${fb.runner_why}`;
  return {
    ...base,
    runner: fb.runner || null,
    runner_why: fb.runner_why,
    runner_rule: rule,
    runner_fallback: needsDeclared && Boolean(fb.runner),
    exec: fb.runner ? process.execPath : null,
    args: fb.runner ? ["--test"] : null,
    nodeFlavored: Boolean(fb.runner),
    error: fb.runner ? null : fb.runner_why,
  };
}

/**
 * WHY THIS FILE IS A TEST, and what will run it: `{path, base, convention, runner, runner_why}`, or null. The
 * convention is the rule that matched - `the .test.ts suffix`, the `test-* prefix (test-load-real-territory.mjs)` or
 * `a script under test/` - so a receipt names the file, the reason it counts, and the runner it used (queue row 1577;
 * the binary ok/RED answer alone could not tell a reader which file was chosen or what ran it). The RUNNER here is
 * only what this tool's node can do with the file; `runnerPlan` is the one that reads the repository's own runner and
 * is what `runTestFile` uses (queue row 1585).
 */
export function testFileMatch(p) {
  const rel = String(p || "").replace(/\\/g, "/");
  if (!rel || !TEST_FILE.test(rel)) return null;
  const base = rel.slice(rel.lastIndexOf("/") + 1);
  const suffix = /\.(test|spec)\.[a-z0-9]+$/i.exec(base);
  const under = /(?:^|\/)(test|tests)\//i.exec(rel);
  const convention = suffix
    ? `the ${suffix[0].toLowerCase()} suffix`
    : /^test-/i.test(base)
      ? `the test-* prefix (${base})`
      : `a script under ${under ? under[1].toLowerCase() : "test"}/`;
  return { path: rel, base, convention, ...runnerFor(rel) };
}

/**
 * One touched file's verdict: the TESTED commit's blob and the MERGE COMMIT's blob, compared as shas (absence is a
 * value too). The right-hand field is `merge`, not `main` (queue row 1573): it is read at the merge commit's own tree,
 * never at the moving origin/main tip, so a render that lands after the merge cannot redden an older landing. A path
 * the landing writes itself is answered with `ok: null` and the reason in `excluded` - neither proved nor red, and
 * named by the caller in the receipt.
 */
export function fileVerdict({ path: rel, tip = null, main = null, excluded = null } = {}) {
  const want = tip == null ? null : String(tip);
  const got = main == null ? null : String(main);
  if (excluded) return { path: rel, tip: want, merge: got, ok: null, excluded: String(excluded) };
  return { path: rel, tip: want, merge: got, ok: want === got };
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
 * being judged: a PRE-FLIGHT has no merge to read yet, so it is red only for what it can see. `comparand` is the
 * commit the left-hand blobs were read at, used only to name it in the sentence.
 *
 * A FILE THE LANDING WRITES ITSELF IS NOT RED (queue row 1573): `fileVerdict` marks it `excluded` with the reason,
 * this loop leaves it alone, and the receipt carries it in its own `excluded` array. It is not counted as proved
 * either - `counts.files_excluded` says how many were left out, so a green can never read as "everything matched".
 */
export function landingVerdict({ pr = null, files = [], tests = [], reports = null, phase = "post", comparand = null } = {}) {
  const reds = [];
  const said = (kind, rel, message) => reds.push({ kind, path: rel || null, message });
  if (phase !== "pre") {
    if (!pr || !pr.number) said("pr", null, "no pull request could be read, so there is no landing to verify");
    else if (!pr.merged) said("pr", null, `PR #${pr.number} reads ${pr.state || "unknown"}, not MERGED - there is no landing to verify`);
    else if (!pr.mergeCommit) said("pr", null, `PR #${pr.number} reads MERGED but names no merge commit, so nothing on main can be attributed to it`);
  }
  const at = pr && pr.mergeCommit ? ` at the merge commit ${SHORT(pr.mergeCommit)}` : " at the merge commit";
  const from = comparand ? ` the tested commit ${SHORT(comparand)} carries` : " the tested commit carries";
  for (const f of files) {
    if (f && (f.ok || f.excluded)) continue;
    const want = f && f.tip ? `blob ${SHORT(f.tip)}` : "no blob (the change deleted it)";
    const got = f && f.merge ? `blob ${SHORT(f.merge)}` : "no blob (absent at the merge)";
    // A RED THAT A PARALLEL LANDING EXPLAINS NAMES THAT LANDING (bug 21, queue row 1631): "the blob differs" alone
    // cannot tell a sibling landing from content this landing lost, and a reader who has to work that out by hand is
    // the habit the receipt exists to remove. The file and the landing are both in the sentence.
    const landing = Array.isArray(f && f.parallel) && f.parallel[0] ? f.parallel[0] : null;
    const who = landing ? `; ${landingLabel(landing)} landed the same file in between, and this landing's own change to it is not what the merge carries` : "";
    said("blob", f && f.path, `${f && f.path} is ${got}${at}, not the ${want}${from}${who}`);
  }
  for (const t of tests) {
    if (t && t.ok) continue;
    const rel = t && t.path;
    if (t && t.budget) said("test", rel, `${rel} was NOT RUN: the test budget was spent before it started, so its landing is unproved`);
    else if (t && t.timeout) said("test", rel, `${rel} did not finish inside its ${t.timeoutS}s bound, so it is unproved`);
    else if (t && t.ran === false) said("test", rel, `${rel} could not be run - ${t.why || "the runner did not start"}`);
    // A RUNNER MISMATCH IS ITS OWN RED (queue row 1588): the file is unproved, and a reader must not be told a test
    // failed when what failed was this tool's choice of runner. It is still RED - never a pass - and the kind says why.
    else if (t && t.failure_kind === "runner") said("runner", rel, `${rel} is UNPROVED - ${t.why}`);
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
      files_excluded: files.filter((f) => f && f.excluded).length,
      // A GREEN THAT NEEDED THE PARALLEL PROOF IS COUNTED (bug 21): a reader of the receipt can see, without reading a
      // single file row, how many comparisons whole-file equality could not answer and the three-way apply proved.
      files_resolved: files.filter((f) => f && f.resolved).length,
      tests: tests.length,
      tests_ok: tests.filter((t) => t && t.ok).length,
      // A GREEN THAT RODE THE FALLBACK IS COUNTED (queue row 1585): a reader of the receipt can see, without reading a
      // single test row, whether any of the green came from node --test standing in for a runner the repository never
      // declared.
      tests_fallback: tests.filter((t) => t && t.runner_fallback).length,
      // A RED THAT IS A RUNNER MISMATCH IS COUNTED APART FROM A FAILING TEST (queue row 1588), for the same reason.
      tests_runner_mismatch: tests.filter((t) => t && !t.ok && t.failure_kind === "runner").length,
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

/**
 * THE COMMIT THE LEFT-HAND BLOBS ARE READ AT (queue row 1573), and why it is chosen rather than taken.
 *
 * The left side of the compare has to be a commit that CARRIES THE PULL REQUEST'S CONTENT: the pre-flight's rebase when
 * this run made one, else an earlier receipt's tested sha ONLY when that receipt says it tested a rebase, else the
 * branch tip. A receipt whose `tested_sha` came from a CLEAN WORKTREE OF MAIN carries main's content, not the pull
 * request's, so comparing the merge with it reddens every file the PR changed AND every file another landing changed
 * in between.
 *
 * MEASURED. PR #1669's first post run had no pre-flight, so it tested a clean worktree of main and recorded that commit
 * (c6448cca) as `tested_sha`. Re-running it read that sha back as the comparand and reddened
 * tools/report-landing-version.mjs (bdfcef0 at c6448cca, deeb7d4 at the merge) - while the branch tip it had recorded
 * all along (407b8460) carries deeb7d4, byte for byte what the merge kept. A receipt that reddens a landing on a
 * comparison it should never have made is the same defect as the render this row was filed over, one layer down.
 *
 * @returns {{sha: string|null, from: string|null}}
 */
export function comparandFor({ testedSha = null, previous = null, tip = null } = {}) {
  if (testedSha) return { sha: String(testedSha), from: "the pre-flight rebase this run made" };
  const was = previous && previous.tested_sha ? String(previous.tested_sha) : null;
  if (was && /rebase/i.test(String(previous.tested_from || ""))) {
    return { sha: was, from: "the tested sha an earlier receipt recorded for its rebase" };
  }
  if (tip) return { sha: String(tip), from: "the branch tip" };
  return { sha: null, from: null };
}

/** The blob of every touched test file at one ref, as `{path: sha|null}` - the key a reused test run is matched on. */
export function testBlobs(repo, ref, files = []) {
  const out = {};
  for (const rel of files.filter(isTestFile)) out[rel] = blobAt(repo, ref, rel);
  return out;
}

// ---------- the verified content, content-addressed (bug 21, queue row 1631) ----------
//
// THE BUG. Two landings run minutes apart; the second rebases onto a base the first just moved. A linear-history
// repository MUST rewrite the branch's shas there, so the commit the pre-flight tested either has a new sha (the
// rebased tip) or no longer exists at all (the pre-flight's rebase is never pushed, so a fresh clone never had it and
// git is free to collect it). A post proof that reads the tested commit's blobs back BY SHA then reads nothing, and
// reds work that is intact. Measured on PR #1705 (merge 37648fc4): `public/assistant.js is blob 5b79313 at the merge
// commit ..., not the blob d9dd80d the tested commit bf07113 carries`, while the work was on main and the receipt's
// own test phase was green. The difference was PR #1704's landing into the same two files.
//
// THE FIX IS THE COMPARISON, NOT THE VERDICT. A BLOB sha IS content: the same bytes are the same sha in every clone
// and every phase, and no base can move it. The pre-flight records the blob of EVERY touched file it verified, and the
// post proof compares the merge commit's blob against that recorded blob - never against a remembered commit. When
// the blobs differ and a parallel landing touched the same file, the PR's OWN change is proved present by applying its
// diff onto the merge parent (a three-way apply); equal to the merge's blob is a resolution, not a drop. Different is
// still RED, and the sentence names the file AND the landing. A parallel landing that touched other files changes
// none of the PR's blobs and is not a failure at all.

/** `path -> blob|null` for every touched file at `ref`; absence is a value, recorded as null. */
export function verifiedBlobs(repo, ref, files = []) {
  const out = {};
  for (const rel of files) out[rel] = blobAt(repo, ref, rel);
  return out;
}

/** git's answer as BYTES, for the two calls whose input/output is content rather than a line of text. */
function gitBytes(repo, args, { timeout = 60000, input = null } = {}) {
  const got = spawnSync("git", ["-C", repo, ...args], {
    input,
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return got && !got.error && got.status === 0 ? got.stdout : null;
}

const isBlobSha = (text) => /^[0-9a-f]{40,64}$/i.test(String(text || ""));

/**
 * THE BRANCH TIP THE PRE-FLIGHT TESTED, RESOLVED (bug 21). `tested` is a sha the receipt remembers; a rebase makes it
 * a commit that either has a new sha or is gone entirely. What survives a rebase is not the sha but the BRANCH: the
 * commits a merge INTRODUCED - `rev-list <merge> --not <merge>^1` - are exactly the replayed branch's commits, or
 * the branch's own commits when the landing kept a merge commit. So the tested content's home is resolved by
 * ancestry, not by guessing a sha: the branch tip the record now names when the merge introduces it, else the head
 * of what the merge introduced. `own` is every commit the merge introduced except the merge itself, which is what
 * lets the receipt tell this landing's files from a parallel landing's.
 */
export function resolveTestedCommit({ repo, tested = null, mergeCommit = null, tip = null } = {}) {
  if (!mergeCommit || !gitOk(repo, ["rev-parse", "--verify", "--quiet", `${mergeCommit}^{commit}`])) return { sha: null, how: null, own: [], introduced: [] };
  const introduced = lines(git(repo, ["rev-list", mergeCommit, "--not", `${mergeCommit}^1`]));
  const all = new Set(introduced);
  const own = introduced.filter((sha) => sha !== mergeCommit);
  if (tip && all.has(tip)) return { sha: tip, how: "the branch tip the pull request record names, a commit this merge introduced", own, introduced };
  const head = own.length ? own[0] : all.has(mergeCommit) ? mergeCommit : null;
  return head
    ? { sha: head, how: "the head of the commits this merge introduced, which is the replayed branch (or the landing itself when it squashed or replayed one commit)", own, introduced }
    : { sha: null, how: null, own: [], introduced: [] };
}

/** The PR number a landing's subject names, when it names one. */
export function prFromSubject(subject) {
  const text = String(subject || "");
  const m = /^Merge pull request #(\d+)/i.exec(text) || /\(pull request #(\d+)\)\s*$/i.exec(text) || /^pull request #(\d+)/i.exec(text);
  return m ? Number(m[1]) : null;
}

/** A landing, as a sentence names it: its PR number when it has one, always its sha and subject. */
export function landingLabel(one) {
  if (!one) return "";
  const who = one.pr ? `PR #${one.pr} (${SHORT(one.sha)})` : `commit ${SHORT(one.sha)}`;
  return one.subject ? `${who} ("${String(one.subject).slice(0, 80)}")` : who;
}

/**
 * THE COMMITS THAT TOUCHED `rel` AND ARE NOT THIS LANDING'S (bug 21). On a linear-history repository the parallel
 * landing is on the merge's first-parent chain; on a merge-commit repository it is the merge's parent's own history.
 * Commits already part of the tested content (ancestors of `forkBase`) are the base, not a landing, and the PR's own
 * replayed commits are skipped by `own`. Newest first, capped, so the proof stays seconds of git reads.
 */
export function landingsTouching({ repo, rel, mergeCommit = null, forkBase = null, own = [] } = {}) {
  const history = mergeCommit ? lines(git(repo, ["rev-list", "--max-count=20", mergeCommit, "--", rel])) : [];
  const ownSet = new Set((own || []).filter(Boolean));
  const found = [];
  for (const sha of history) {
    if (sha === mergeCommit || ownSet.has(sha)) continue;
    // AN ANCESTOR OF THE FORK BASE IS THE TESTED CONTENT, not a landing that arrived in between.
    if (forkBase && gitOk(repo, ["merge-base", "--is-ancestor", sha, forkBase])) continue;
    const subject = git(repo, ["log", "-1", "--format=%s", sha]) || "";
    found.push({ sha, subject, pr: prFromSubject(subject) });
    if (found.length >= 3) break;
  }
  return found;
}

const binaryish = (buffer) => Buffer.isBuffer(buffer) && buffer.subarray(0, 8000).includes(0);

/**
 * THE PR'S OWN CHANGE, PROVED PRESENT (bug 21). Whole-file blob equality can only hold when nothing else touched the
 * file, so a parallel landing that did touch it manufactures a difference that is not a loss. This applies the PR's
 * own diff - the blob it verified, against the blob at the fork base - onto the merge's parent, exactly the three-way
 * merge git itself would make, and answers the blob sha of the result. Equal to the merge commit's blob: the change
 * is present byte for byte and the rest of the difference is the other landing's. Not equal (or a conflict): the
 * lander really did drop or change the PR's content.
 */
export function applyPrChange({ repo, baseBlob = null, prBlob = null, mainBlob = null } = {}) {
  // A DELETION IS PROVED BY ABSENCE: the change removes the path, so the merge carrying it is the merge lacking it.
  if (prBlob == null) return { ok: mainBlob == null, sha: null, how: "the change deletes the file, so its presence is the path being absent" };
  if (baseBlob == null || mainBlob == null) {
    return { ok: false, sha: null, how: "the file has no three-way base - it was added on one side only - so the change cannot be applied" };
  }
  const current = gitBytes(repo, ["cat-file", "-p", mainBlob]);
  const base = gitBytes(repo, ["cat-file", "-p", baseBlob]);
  const other = gitBytes(repo, ["cat-file", "-p", prBlob]);
  if (!current || !base || !other) return { ok: false, sha: null, how: "a blob could not be read" };
  if (binaryish(current) || binaryish(other)) return { ok: false, sha: null, how: "the file is binary, so a byte-for-byte three-way apply cannot be compared" };
  const box = mkdtempSync(path.join(os.tmpdir(), "wag-verify-landing-apply-"));
  try {
    writeFileSync(path.join(box, "current"), current);
    writeFileSync(path.join(box, "base"), base);
    writeFileSync(path.join(box, "other"), other);
    // `git merge-file -p current base other` takes the change base -> other and applies it to current, which is the
    // question this proof asks: main's version before this landing, the PR's version, the fork point.
    const merged = gitBytes(repo, ["merge-file", "-p", "--quiet", path.join(box, "current"), path.join(box, "base"), path.join(box, "other")], { timeout: 30000 });
    if (!merged) return { ok: false, sha: null, how: "the PR's change conflicts when applied onto the merge parent, so it cannot be proved present" };
    const sha = gitBytes(repo, ["hash-object", "-t", "blob", "--stdin"], { input: merged });
    const id = sha ? String(sha).trim() : "";
    return isBlobSha(id)
      ? { ok: true, sha: id, how: "a three-way apply of the PR's change onto the merge parent" }
      : { ok: false, sha: null, how: "the applied content could not be hashed" };
  } finally {
    rmSync(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/** A stable key over the base, the tested tree and the touched test blobs: the same content is a free re-check. */
export function testKey({ baseCommit = null, testedTree = null, blobs = {} } = {}) {
  const body = JSON.stringify({ base: baseCommit, tree: testedTree, blobs: Object.keys(blobs).sort().map((k) => [k, blobs[k]]) });
  return createHash("sha256").update(body).digest("hex").slice(0, 32);
}

// ---------- the pull request ----------

/**
 * The PR record, normalized off gh's `--json` shape (or a fixture that copies it, or a host reader below): `mergeCommit`
 * is an object with an `oid` in gh's answer, `files` are objects with a `path`, and `state` is the host's word
 * uppercased. `repo` is the `owner/repo` the record belongs to - its own `repo`, GitHub's repository name, or the
 * repository in its `url` - and is what keys the receipt (queue row 1563).
 */
export function normalisePr(raw) {
  const doc = raw && typeof raw === "object" ? raw : {};
  const number = Number(doc.number);
  const state = String(doc.state || "").trim().toUpperCase();
  const mergeCommit =
    (doc.mergeCommit && typeof doc.mergeCommit === "object" ? String(doc.mergeCommit.oid || doc.mergeCommit.id || "") : String(doc.mergeCommit || "")).trim() || null;
  const headName = String(doc.headRefName || doc.head || "").trim() || null;
  const headCommit = String(doc.headRefOid || doc.headCommit || "").trim() || null;
  const files = (Array.isArray(doc.files) ? doc.files : [])
    .map((f) => (typeof f === "string" ? f : f && (f.path || (f.path && f.path.toString) || f.toString)))
    .map((p) => String(p && p.toString ? p.toString() : p || "").trim())
    .filter(Boolean);
  const url = String(doc.url || "").trim() || null;
  const repo =
    normaliseRepoName(doc.repo) ||
    normaliseRepoName(doc.repository && (doc.repository.nameWithOwner || doc.repository.name)) ||
    repoKeyOfUrl(url) ||
    null;
  return {
    number: Number.isFinite(number) && number > 0 ? number : null,
    url,
    repo,
    source: String(doc.source || "").trim() || null,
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
  // THE CHECKOUT THE READ RUNS IN (queue row 1735). `gh` resolves `pr view` against the repository of the directory it
  // runs in, so a verifier started from the panel checkout used to read the PANEL's PR of that number however the
  // brief had named the repository: two RED receipts were written against agent-worktree-gui's #86 and #37 while the
  // landing was IA/n8n-workflow's. `cwd` is the checkout being verified (`--repo`, else the current directory).
  const cwd = opt.cwd || undefined;
  if (!opt.gh) return (args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000, cwd });
  return (args) => execFileSync(process.execPath, [opt.gh, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000, cwd });
}

/**
 * Read one PR record. `repo` is a repository this run NAMED (`--repo-key`) and is passed to `gh` as `--repo`, so a run
 * started in another checkout still reads the repository the brief named (queue row 1735); `cwd` is the checkout the
 * read runs in, so `--repo <path>` is honoured too. Both are optional, and a run that names neither reads exactly the
 * PR it always did.
 */
export function readPr(gh, pr, { repo = null, cwd = null } = {}) {
  const named = normaliseRepoName(repo);
  const args = ["pr", "view", String(pr), "--json", PR_JSON_FIELDS];
  if (named) args.push("--repo", named);
  const out = gh(args, cwd ? { cwd } : undefined);
  return normalisePr(JSON.parse(out));
}

// ---------- a Bitbucket Server pull request, read natively (queue row 1563) ----------
//
// `gh` reads GitHub and nothing else, so a Sefl Bitbucket PR could not be read by this tool at all: the record had to
// be hand-built six times in one day and passed with --pr-json. This reads it: the PR record for `state`, the source
// branch and its head, and `/changes` (paginated) for the touched paths, with `Authorization: Bearer` from
// BITBUCKET_SEFL_TOKEN - never in argv, always on curl's stdin (a process list is not a secret store).
//
// THE MERGE COMMIT IS NOT IN BITBUCKET'S ANSWER. Its PR record reports `state: MERGED` and carries no merge commit id,
// and `toRef.latestCommit` stays at the target it had when the merge ran. So the commit is found on the base by its
// MERGE SUBJECT - `Merge pull request #79 in IA/ai-pipeline-gui from <branch> to main`, or a squash's
// `<title> (pull request #79)` - which is exactly how the hand-built records found it. An instance that does report
// one (`properties.mergeCommit`) is believed first.
export const BITBUCKET_DEFAULT_URL = "https://git.sefl.com";

/** `owner/repo` plus the environment, reduced to the two path segments and the credential a REST read needs. */
export function bitbucketTarget({ repoName = null, baseUrl = null, token = null } = {}) {
  const name = normaliseRepoName(repoName);
  if (!name) {
    return { ok: false, error: "no repository could be named for the Bitbucket read - pass --repo-key <owner/repo> or name a remote this clone carries" };
  }
  const [project, slug] = name.split("/");
  const raw = String(baseUrl || process.env.BITBUCKET_SEFL_URL || BITBUCKET_DEFAULT_URL).trim().replace(/\/+$/, "");
  const api = /\/rest\/api\/1\.0$/i.test(raw) ? raw : `${raw}/rest/api/1.0`;
  const secret = String(token || process.env.BITBUCKET_SEFL_TOKEN || "").trim();
  if (!secret) {
    return {
      ok: false,
      error:
        "BITBUCKET_SEFL_TOKEN is not set in this process (the Sefl token is a User-scope variable, so a non-login shell " +
        "often reads it empty), so the Bitbucket PR cannot be read - set it for this command, or hand the record in with --pr-json (the recipe is in --help)",
    };
  }
  return { ok: true, project, slug, api, token: secret, repo: name };
}

const curlValue = (key, value) => `${key} = "${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** One Bitbucket REST read, through curl with the credential on stdin. Throws a sentence, never a token. */
export function bitbucketGet(target, rel, { timeoutS = 20 } = {}) {
  const url = `${target.api}${rel}`;
  // THE CREDENTIAL IS THE ONLY THING ON STDIN. curl's config parser is version-sensitive about some options
  // (`write-out` is refused on this host's build), so the request itself is argv and only the Authorization header,
  // which must not appear in a process list, travels through `--config -`.
  const config = curlValue("header", `Authorization: Bearer ${target.token}`);
  let out;
  try {
    out = execFileSync(
      "curl",
      ["--config", "-", "-sS", "--max-time", String(Math.max(1, Math.round(timeoutS))), "-H", "Accept: application/json", "-w", "\n%{http_code}", url],
      {
        input: config,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
        timeout: (timeoutS + 10) * 1000,
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      },
    );
  } catch (e) {
    const why = String((e && e.stderr) || (e && e.message) || e).trim().split("\n")[0];
    throw new Error(`the Bitbucket read of ${rel} could not run - ${why || "curl answered nothing"}`);
  }
  const cut = out.lastIndexOf("\n");
  const status = Number(out.slice(cut + 1).trim());
  const body = out.slice(0, cut);
  if (!Number.isFinite(status) || status < 200 || status >= 300) {
    let said = "";
    try {
      const doc = JSON.parse(body);
      said = ` - ${String((doc && doc.message) || "").trim()}`;
    } catch {
      said = "";
    }
    throw new Error(`Bitbucket answered ${Number.isFinite(status) ? status : "no status"} for ${rel}${said}`);
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`Bitbucket's answer for ${rel} was not JSON`);
  }
}

const bbPath = (value) => {
  if (value == null) return null;
  if (typeof value === "string") return value;
  if (typeof value.toString === "string") return value.toString;
  return null;
};

/** Every path a Bitbucket PR touches, from `/changes` paginated to its last page. Moves list both sides. */
export function bitbucketChangedPaths(target, pr, { maxPages = 25 } = {}) {
  const base = `/projects/${encodeURIComponent(target.project)}/repos/${encodeURIComponent(target.slug)}/pull-requests/${encodeURIComponent(pr)}/changes`;
  const out = new Set();
  let start = null;
  for (let page = 0; page < maxPages; page += 1) {
    const doc = bitbucketGet(target, `${base}?limit=1000${start == null ? "" : `&start=${start}`}`);
    for (const entry of (doc && doc.values) || []) {
      const to = bbPath(entry && entry.path);
      if (to) out.add(String(to));
      const from = bbPath(entry && entry.srcPath);
      if (from) out.add(String(from));
    }
    if (!doc || doc.isLastPage !== false || doc.nextPageStart == null) break;
    start = doc.nextPageStart;
  }
  return [...out];
}

/** A Bitbucket Server PR as this tool's PR record. */
export function readPrBitbucket(target, pr) {
  const rel = `/projects/${encodeURIComponent(target.project)}/repos/${encodeURIComponent(target.slug)}/pull-requests/${encodeURIComponent(pr)}`;
  const doc = bitbucketGet(target, rel);
  const self = (doc && doc.links && doc.links.self && doc.links.self[0] && doc.links.self[0].href) || null;
  const merged = doc && doc.properties && doc.properties.mergeCommit ? doc.properties.mergeCommit : null;
  return normalisePr({
    number: (doc && doc.id) || pr,
    url: self,
    repo: target.repo,
    state: doc && doc.state,
    mergeCommit: merged ? merged.id || merged : null,
    baseRefName: doc && doc.toRef && doc.toRef.displayId,
    headRefName: doc && doc.fromRef && doc.fromRef.displayId,
    headRefOid: doc && doc.fromRef && doc.fromRef.latestCommit,
    files: bitbucketChangedPaths(target, pr),
    source: "bitbucket",
  });
}

/** A regex for text git will be asked to match, with everything that is not a word character escaped. */
const escapeRe = (text) => String(text || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The merge commit a merged Bitbucket PR left on its base, found by the subject the instance writes for it: a merge
 * commit's `Merge pull request #79 in IA/ai-pipeline-gui from <branch> to main`, or a squash commit's
 * `<title> (pull request #79)`. First-parent history only, so a commit that merely mentions the PR on a side branch
 * is never mistaken for the landing.
 */
export function mergeCommitBySubject(root, { baseRef = null, number = null, project = null, slug = null, limit = 400 } = {}) {
  const n = Math.trunc(Number(number));
  if (!root || !baseRef || !(n > 0)) return null;
  const named = project && slug ? new RegExp(`^Merge pull request #${n} in ${escapeRe(project)}/${escapeRe(slug)}\\b`, "i") : null;
  const squash = new RegExp(`\\(pull request #${n}\\)\\s*$`, "i");
  for (const line of lines(git(root, ["log", "--first-parent", "--format=%H%x09%s", "-n", String(Math.max(1, limit)), baseRef]))) {
    const at = line.indexOf("\t");
    if (at < 0) continue;
    const subject = line.slice(at + 1);
    if ((named && named.test(subject)) || squash.test(subject)) return line.slice(0, at);
  }
  return null;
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
export const SANDBOX_FAMILY = VERIFY_BOX_FAMILY;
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
 * INSTALLED DEPENDENCIES ARE NOT CONTENT, AND A FRESH WORKTREE HAS NONE (queue row 1577).
 *
 * A throwaway tree is cut from a commit, and `node_modules` is never in a commit - so a test that imports a package
 * (`google-keys-view.test.ts` imports react, react-dom and typescript; `test-load-real-territory.mjs` builds the
 * planner and starts it) could not run in it at all, and the receipt read RED for a reason that says nothing about the
 * change. The fix is not to run the test in the live checkout, where untracked files could make it pass: every
 * `node_modules` directory the checkout has is LINKED into the throwaway tree at the same relative path, so the tree
 * still carries exactly the commit's content while the packages it imports resolve as they do in the checkout.
 *
 * The link is a junction on Windows and a directory symlink elsewhere, and no directory inside a `node_modules` is
 * ever walked: a package manager's own symlinks (pnpm's .pnpm store) must not be treated as dependencies of their own.
 * Nothing here is written to the checkout; the links live in the throwaway box and are removed with it, by
 * `unlinkDependencies` before the box is deleted so the delete never walks through a link into the real tree.
 */
const WALK_SKIP = new Set([".git", ".worktrees", "node_modules", ".cache", ".next", ".turbo", "coverage", "dist", "build", "out", "tmp", "logs"]);

export function linkDependencies(repo, dir, { maxDepth = 7 } = {}) {
  const out = { linked: [], skipped: [], errors: [] };
  const source = path.resolve(repo);
  const target = path.resolve(dir);
  if (!source || !target || source === target) return out;
  const walk = (at, rel, depth) => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch (e) {
      out.errors.push(`${rel || "."}: ${(e && e.code) || "unreadable"}`);
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.name === "node_modules") {
        const dest = path.join(target, ...childRel.split("/"));
        if (existsSync(dest)) {
          out.skipped.push(childRel);
          continue;
        }
        try {
          mkdirSync(path.dirname(dest), { recursive: true });
          symlinkSync(path.join(source, ...childRel.split("/")), dest, process.platform === "win32" ? "junction" : "dir");
          out.linked.push(childRel);
        } catch (e) {
          out.errors.push(`${childRel}: ${(e && e.code) || "link failed"}`);
        }
        continue;
      }
      if (WALK_SKIP.has(entry.name)) continue;
      walk(path.join(at, entry.name), childRel, depth + 1);
    }
  };
  walk(source, "", 0);
  return out;
}

/** Remove the dependency links this tool put in a box, BEFORE the box is deleted: a recursive delete must never
 *  follow a junction into the live checkout's `node_modules`. */
export function unlinkDependencies(dir) {
  const removed = [];
  const root = path.resolve(dir);
  const walk = (at) => {
    let entries;
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(at, entry.name);
      if (entry.isSymbolicLink()) {
        if (entry.name !== "node_modules") continue;
        try {
          rmSync(full, { recursive: true, force: true });
          removed.push(full);
        } catch {
          /* a link the delete could not take is left to the caller's own removal */
        }
        continue;
      }
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(root);
  return removed;
}

/**
 * A registered worktree of `ref` in a fresh box, or an error. The box carries an owner stamp (`owner.json`: the pid
 * and the time) that the sweep reads to tell a live check from a dead one, and every path out of this module removes
 * it: see the three layers above.
 */
export function makeWorktree(repo, ref, { parent = null } = {}) {
  // A SINGLE, FIXED-SHAPE PARENT (queue row 1760). Every box the pre-flight cuts now lives directly in `<tmp>/wl/`, on
  // every host, whatever depth the OS temp root happens to have - one parent a sweep and a predicate can look in, and
  // one place `tools/landing-own-scratch.mjs` can name. The leaf still starts with the family token, so the sweep's name
  // rule, the record beside the box and every existing kit find it unchanged.
  //
  // WHAT THIS DOES NOT CLAIM: it is not a length win. Measured on this host, the box's `content` path moved from 66 to
  // 70 characters (the temp root's depth is inherited either way), and the row's own red could not be reproduced by
  // length at all: the same test file is green 22/22 in a box at 90, 176 and 70 characters. The fix this row needs is
  // in the second half - the pre-flight naming its own scratch to every child it starts - not in this line.
  let box;
  try {
    mkdirSync(shortRoot(), { recursive: true });
    box = parent || mkdtempSync(path.join(shortRoot(), SANDBOX_FAMILY));
  } catch (e) {
    return { ok: false, dir: null, box: null, error: `the pre-flight's box could not be cut under ${shortRoot()} - ${(e && e.message) || e}` };
  }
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
  const deps = linkDependencies(repo, dir);
  const live = { repo, dir, box, commit: git(dir, ["rev-parse", "HEAD"]), deps };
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
    // THE LINKS OUT FIRST: a recursive delete that walked a node_modules junction would delete the live checkout's
    // packages, so every dependency link this tool made is removed before anything else touches the tree.
    try {
      unlinkDependencies(dir);
    } catch {
      /* an unlink that fails is still ahead of the delete below, which git performs itself */
    }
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
export function sweepSandboxes(repo, { root = null, roots = null, olderMs = 30 * 60 * 1000, now = Date.now() } = {}) {
  const out = { removed: [], pruned: [], kept: [], roots: [], error: null };
  const listed = git(repo, ["worktree", "list", "--porcelain"]);
  if (listed == null) {
    out.error = "git worktree list could not be read";
    return out;
  }
  // BOTH ROOTS, because the lander moved (queue row 1760): the boxes cut now live in `<tmp>/wl/`, and the ones an
  // earlier run cut sit directly in the temp root. A sweep that searched only the new one would leave every older box
  // standing, which is the pile this row exists to end.
  const searched =
    roots && roots.length
      ? roots.map((r) => path.resolve(r))
      : root
        ? [path.resolve(root)]
        : boxRoots().map((r) => path.resolve(r));
  out.roots = searched;
  for (const blockText of listed.split(String.fromCharCode(10) + String.fromCharCode(10))) {
    const line = /^worktree (.+)$/m.exec(blockText);
    if (!line) continue;
    const at = line[1].trim();
    const box = path.dirname(at);
    if (!path.basename(box).startsWith(SANDBOX_FAMILY)) continue;
    const rootPath = searched.find((r) => path.resolve(at).startsWith(r));
    if (!rootPath) continue;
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
  for (const rootPath of searched) {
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
  }
  return out;
}

// ---------- the landing scratch family, its records, and the sweep that finishes a kill (queue row 1643) ----------
//
// WHY IT LIVES HERE AND NOT IN ITS OWN MODULE. `land-pr.mjs` imports this file already, and a test fixture copies
// `tools/` by an explicit LIST (`copyTools` in test/land-pr-repo.test.js) - so a module the lander imported but the
// list did not name made every fixture landing die at import with ERR_MODULE_NOT_FOUND. The reader's command is a thin
// CLI (`tools/sweep-landing-scratch.mjs`) over these exports, which is the only half a fixture never needs.
// THE FAMILY A LANDING'S OWN SCRATCH TREE IS NAMED IN: `land-pr.mjs` cuts `mkdtemp(<tmp>/wag-landing-pr<N>-XXXXXX)`,
// so the leaf carries the family token, the PR when one is known, and the six characters `mkdtemp` appends. Nothing
// else in this repository writes that name, and a name is never the only gate - the record or the attribution below
// is what decides.
export const LANDING_TREE_FAMILY = "wag-landing-";

// THE PROVING BOXES. A landing is also proved inside a sandbox its caller built, and those sandboxes are named by the
// kit that makes them, not by the lander: `wtgui-land-pr-` (test/land-pr-repo.test.js, test/land-pr-command.test.js)
// and `wag-landing-cut-` (test/landing-cut.test.js) are the two live families, and `wag-landing-no-ask-` is an older
// generator's name that three directories still carry. They hold a whole fixture repository each (`origin.git`,
// `work/`, `linked/`, `gh.json`, `gh.log`) and they were 450.9 MB of this host's temp root on 2026-12-31.
//
// A BOX THAT CARRIES A STAMP IS JUDGED BY IT (queue row 1698). `tools/landing-scratch-owner.mjs` is the stamp's
// writer, and `openProvingBox` is the one call a kit makes: the box then names its pid, host, kit and run, and the
// record branch below takes it when that owner is dead - the same rule a landing tree's record already had. A box
// with NO stamp is still unknown rather than garbage: the 805 unstamped boxes this rule found on 2026-12-31 are the
// row's own count of the debt, and they are only ever taken behind `--legacy-age`.
export const PROVING_BOX_FAMILIES = ["wtgui-land-pr-", "wag-landing-cut-", "wag-landing-no-ask-"];

// The record: inside the tree's `.git` (removed with the tree, invisible to `git status`), and beside it (covers the
// clone). One document, two places, and either one is enough to find the tree.
export const RECORD_INSIDE = "wag-landing-record.json";
export const RECORD_BESIDE_SUFFIX = ".wag-landing.json";

// A directory written to inside this window is never taken, whatever else says it is free: a landing in flight writes
// its tree within seconds of cutting it, and the microsecond between `mkdtemp` and the record must not read as a dead
// run. 30 minutes is the same bound `verify-landing.mjs` gives its own unstamped boxes.
export const LIVE_BOUND_MS = 30 * 60 * 1000;

const realPathOf = (at) => {
  try {
    return realpathSync.native ? realpathSync.native(at) : realpathSync(at);
  } catch {
    return path.resolve(at);
  }
};

/** Where a tree's two records live. */
export function recordPaths(dir) {
  const at = path.resolve(dir);
  return { inside: path.join(at, ".git", RECORD_INSIDE), beside: `${at}${RECORD_BESIDE_SUFFIX}` };
}

/**
 * Write the landing's record. Best effort by design: a landing must never be refused because a note about its
 * scratch directory could not be written, but the caller is told, so it can say that a killed landing would leave a
 * tree nobody can attribute. The sidecar goes down first and the inside copy second (`<dir>/.git` exists only after
 * the clone), so every moment of a landing's life carries at least one record.
 */
export function writeLandingRecord(dir, doc) {
  const at = path.resolve(dir);
  const body = `${JSON.stringify({ version: 1, tree: at, name: path.basename(at), ...doc }, null, 2)}${"\n"}`;
  let wrote = false;
  for (const target of [recordPaths(at).beside, recordPaths(at).inside]) {
    try {
      writeFileSync(target, body, "utf8");
      wrote = true;
    } catch {
      /* the other copy is still a record; the caller reports the failure only when neither landed */
    }
  }
  return wrote;
}

/** Read whichever record a tree carries: the inside copy first (it travels with the tree), then the sidecar. */
export function readLandingRecord(dir) {
  const at = path.resolve(dir);
  const { inside, beside } = recordPaths(at);
  for (const [file, from] of [[inside, "inside"], [beside, "beside"]]) {
    try {
      const doc = JSON.parse(readFileSync(file, "utf8"));
      if (doc && typeof doc === "object") return { doc, from, file };
    } catch {
      /* a record that cannot be read is a record that is not there */
    }
  }
  return null;
}

/** Remove both records. Called after the tree itself is gone, so a held tree keeps the record that names it. */
export function clearLandingRecord(dir) {
  const { inside, beside } = recordPaths(path.resolve(dir));
  for (const file of [beside, inside]) {
    try {
      rmSync(file, { force: true });
    } catch {
      /* a record that will not delete is a candidate the next sweep reports as a record beside no tree */
    }
  }
}

// ---------- who owns a tree ----------

// The command line of every live process, read ONCE and lazily. On Windows a process's working directory is not
// readable, so a shell sitting in a directory with nothing on its command line is invisible here - a limit this tool
// states rather than papers over. `null` means the read did not answer, and an answer this host cannot give is never
// read as "the owner is gone": callers treat null as ALIVE.
let processTable;
export function processCommandLines({ force = false } = {}) {
  if (processTable !== undefined && !force) return processTable;
  const out = new Map();
  try {
    if (process.platform === "win32") {
      const ps = spawnSync(
        "powershell",
        ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"],
        { encoding: "utf8", timeout: 20000, windowsHide: true },
      );
      if (ps.status !== 0 || !ps.stdout) {
        processTable = null;
        return null;
      }
      for (const line of ps.stdout.split("\n")) {
        const at = line.indexOf(" ");
        if (at < 0) continue;
        const pid = Number(line.slice(0, at).trim());
        if (Number.isFinite(pid) && pid > 0) out.set(pid, line.slice(at + 1));
      }
    } else {
      for (const name of readdirSync("/proc")) {
        if (!/^\d+$/.test(name)) continue;
        try {
          out.set(Number(name), readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0").join(" "));
        } catch {
          /* a process that ended between the listing and the read */
        }
      }
    }
  } catch {
    processTable = null;
    return null;
  }
  processTable = out;
  return out;
}

// The lander's own command line, and NOT another program that merely shares four letters: `land-pr.mjs` is the tool,
// `land-pr-command.mjs` is its npm route, and `land-pr-repo.test.js` (a test) is not a landing.
const LANDER_COMMAND = /(?:^|[\\/\s"'])land-pr(?:-command)?\.mjs(?:$|[\s"'])/;

/**
 * Is the process named in a record still the landing that cut the tree? Three answers, and only one releases a tree:
 *
 *   alive   - the pid exists AND its command line is a lander. A recycled pid that now belongs to the gateway, a
 *             shell or a test is NOT an owner, and that distinction is the whole reason the command line is read.
 *   dead    - the pid does not exist, or it exists as some other program.
 *   unknown - the process table cannot be read on this host, or the record names another host. A tree whose owner
 *             cannot be judged is kept: the cost of keeping is disk, the cost of taking is somebody's landing.
 *
 * `readCommandLine: false` skips the table entirely and answers `alive` for any pid that exists. That is the CHEAP
 * path a landing's own pre-flight takes: reading every process's command line is one PowerShell call of a second or
 * more, and a pre-flight that pays it on every landing would cost the suite minutes. What the cheap path gives up is
 * only the RECYCLED pid - a tree whose pid now belongs to another program is kept until that program exits, and the
 * next sweep takes it. That is a leak of a minute, and it is the safe direction to guess in.
 */
export function ownerStatus(doc, { host = os.hostname(), table, readCommandLine = true } = {}) {
  const pid = Number(doc && doc.pid);
  if (!Number.isFinite(pid) || pid <= 0) return { state: "unknown", why: "its record names no pid" };
  if (doc.host && String(doc.host).toLowerCase() !== String(host).toLowerCase()) {
    return { state: "unknown", why: `it was cut on ${doc.host}, so this host cannot judge its pid ${pid}` };
  }
  try {
    process.kill(pid, 0);
  } catch (e) {
    return e && e.code === "EPERM"
      ? { state: "alive", why: `process ${pid} exists (this account cannot signal it)` }
      : { state: "dead", why: `the process that cut it (pid ${pid}) is gone` };
  }
  if (!readCommandLine) return { state: "alive", why: `process ${pid} is still alive` };
  const lines = table === undefined ? processCommandLines() : table;
  if (!lines) return { state: "unknown", why: `process ${pid} is alive and this host will not read its command line` };
  const line = String(lines.get(pid) || "");
  if (LANDER_COMMAND.test(line)) return { state: "alive", why: `the landing that cut it (pid ${pid}) is still running` };
  return { state: "dead", why: `pid ${pid} now belongs to another program (${line.trim().slice(0, 90) || "no command line"})` };
}

// ---------- what a directory is, and what it has cost ----------

const REPARSE = 0x400;

function isLinkOrReparse(at) {
  try {
    const st = lstatSync(at);
    if (st.isSymbolicLink()) return true;
    return Boolean((st.st_file_attributes || 0) & REPARSE);
  } catch {
    return false;
  }
}

/** File count, logical bytes and the newest write under a directory. Junctions are pruned, never followed. */
export function measureTree(root) {
  let files = 0;
  let bytes = 0;
  let newest = 0;
  const visit = (at) => {
    let entries;
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(at, entry.name);
      try {
        if (entry.isDirectory()) {
          if (isLinkOrReparse(full)) continue;
          visit(full);
          continue;
        }
        const st = lstatSync(full);
        files += 1;
        bytes += st.size;
        if (st.mtimeMs > newest) newest = st.mtimeMs;
      } catch {
        /* a file that vanished between the listing and the stat is already gone */
      }
    }
    try {
      const st = lstatSync(at);
      if (st.mtimeMs > newest) newest = st.mtimeMs;
    } catch {
      /* see above */
    }
  };
  visit(path.resolve(root));
  return { files, bytes, newest };
}

/** The primary a `--shared` clone was cut from, read from the clone's own alternates file, or null. */
export function sharedPrimary(dir) {
  try {
    const text = readFileSync(path.join(dir, ".git", "objects", "info", "alternates"), "utf8");
    for (const line of text.split("\n")) {
      const at = line.trim();
      if (!at) continue;
      // `<primary>/.git/objects` -> `<primary>`. A primary in a `.worktrees` directory or a bare repository keeps the
      // answer it has, because that path is still the thing whose existence is being judged.
      const cut = at.replace(/[\\/]\.git[\\/]objects[\\/]?$/, "");
      if (cut !== at) return cut;
    }
  } catch {
    /* a clone with no alternates file was not cut `--shared`, which is not this tool's business */
  }
  return null;
}

/** The MB a byte count reads as, one decimal, for a line a reader scans. */
export const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
const hours = (ms) => `${(ms / 3600000).toFixed(1)}h`;

// ---------- the sweep ----------

/**
 * Sweep the landing families under `root` (default `os.tmpdir()`).
 *
 * `apply`      false is a dry run: every candidate is printed with its verdict and its size, and nothing is removed.
 * `legacyAge`  hours, or null. With null (the default) a directory with no record is NEVER removed, whatever its
 *              age: the unrecorded pile is reported, counted and left standing, which is the rule that a scratch
 *              tree with no record is unknown rather than garbage. With a number, the row-1643 bound applies to
 *              those entries as a deliberate widening, and every line it takes says `legacy`.
 * `sizes`      measure the KEPT entries too; the dry run always measures what it would take.
 * `table`      the process table, injected by a fixture; undefined reads this host's.
 * `liveRuns`   the panel's running job ids as a Set (or any container `has`/`includes` answers for). A stamped box
 *              whose run is still in it is kept whatever its pid says - the second proof, and the one that speaks for
 *              a run whose earlier shell has already exited. Undefined is "no cross-check", not "nothing is running".
 * `onTake`     called with a candidate BEFORE it is removed, so a caller prints what it is about to do.
 */
export function sweepLandingScratch({
  root = os.tmpdir(),
  apply = false,
  legacyAge = null,
  sizes = false,
  now = Date.now(),
  table,
  commandLine = true,
  liveRuns = null,
  liveBoundMs = LIVE_BOUND_MS,
  onTake = null,
} = {}) {
  const report = {
    ok: true,
    root: null,
    error: null,
    apply,
    legacyAge,
    scanned: 0,
    trees: 0,
    boxes: 0,
    records: 0,
    taken: [],
    kept: [],
    bytesTaken: 0,
    bytesKept: 0,
    ms: 0,
  };
  const started = Date.now();
  if (!root || !path.isAbsolute(String(root))) {
    report.ok = false;
    report.error = `the sweep needs an absolute root to sweep, and ${JSON.stringify(String(root || ""))} is not one`;
    return report;
  }
  const rootPath = path.resolve(String(root));
  let rootReal;
  try {
    rootReal = realPathOf(rootPath);
  } catch (e) {
    report.ok = false;
    report.error = `the sweep's root ${rootPath} cannot be resolved - ${(e && e.message) || e}`;
    return report;
  }
  report.root = rootPath;

  // BOTH proofs: abspath alone lets a junction through, and realpath alone cannot be spelled for a path that is not
  // there. A candidate must be inside the root by both, and never under the repository's own tree directory.
  const outside = (at) => {
    const resolved = path.resolve(at);
    const rel = path.relative(rootReal, realPathOf(resolved));
    if (rel.startsWith("..") || path.isAbsolute(rel)) return `it resolves outside ${rootPath}`;
    if (resolved.split(/[\\/]/).includes(".worktrees")) return "it sits under a .worktrees directory, which is a different audit's subject";
    return null;
  };

  let names = [];
  try {
    names = readdirSync(rootPath).filter(
      (n) => n.startsWith(LANDING_TREE_FAMILY) || PROVING_BOX_FAMILIES.some((f) => n.startsWith(f)),
    );
  } catch (e) {
    report.ok = false;
    report.error = `the temp root ${rootPath} cannot be listed - ${(e && e.message) || e}`;
    return report;
  }

  // The process table is read LAZILY - one PowerShell call is a second of a sweep, and only a candidate whose pid is
  // still alive needs it. `table` is injected by a fixture; undefined means "read this host's, once"; `commandLine:
  // false` means "do not read it at all", which is the cheap path the lander's own pre-flight takes.
  const lines = () => (commandLine ? (table === undefined ? processCommandLines() : table) : null);
  const namedByALiveProcess = (at) => {
    const table = lines();
    if (!table) return null;
    const want = path.resolve(at).toLowerCase().replace(/\\/g, "/");
    for (const [pid, line] of table) {
      if (!line) continue;
      const hay = String(line).toLowerCase().replace(/\\/g, "/");
      let from = hay.indexOf(want);
      while (from >= 0) {
        const after = hay.slice(from + want.length, from + want.length + 1);
        if (after === "" || /[\s"']/.test(after)) return { pid, line: String(line).trim().slice(0, 120) };
        from = hay.indexOf(want, from + 1);
      }
    }
    return null;
  };

  // A "quiet" read: the newest write anywhere under the directory, and how long ago it was. The walk is the
  // expensive half of a sweep and it is only paid for a candidate that has already failed every other attribution.
  const quietAge = (at) => {
    const measured = measureTree(at);
    return { bytes: measured.bytes, files: measured.files, quietMs: Math.max(0, now - measured.newest) };
  };

  // Every candidate is judged ONCE, and the verdict is a sentence a reader can act on: `why` is printed for a kept
  // directory as well as for a taken one, so a pile left standing is explained instead of ignored.
  const judge = (at, kind) => {
    const reason = outside(at);
    if (reason) return { verdict: "keep", why: reason };
    if (isLinkOrReparse(at)) return { verdict: "keep", why: "it is a link or a junction, and a sweep never follows one" };

    const record = readLandingRecord(at);
    if (record) {
      // TWO OWNERS, TWO MATCHERS (queue row 1698). A landing tree's record names the lander, and nothing but a lander
      // may hold that clone. A PROVING BOX's stamp names the test kit that cut it, and a live test run must never be
      // read as "another program" - `boxOwnerStatus` is the box's own rule, and it is the reason this branch has a
      // fork in it at all. No `table` is passed in: both judges read the command line only when the pid is still
      // alive, which is the one case that needs it, and each read is cached for the whole sweep.
      const isBox = record.doc.kind === BOX_RECORD_KIND;
      const owner = isBox
        ? boxOwnerStatus(record.doc, { table, readCommandLine: commandLine, liveRuns })
        : ownerStatus(record.doc, { table, readCommandLine: commandLine });
      const said = isBox
        ? record.doc.kit
          ? `kit ${record.doc.kit}`
          : "a proving box with no kit named"
        : record.doc.pr
          ? `PR ${record.doc.pr}`
          : "no PR recorded";
      const phase = record.doc.phase ? `, phase ${record.doc.phase}` : "";
      if (owner.state === "alive") return { verdict: "keep", why: `${owner.why} (${said}${phase}, cut ${record.doc.at || "at an unrecorded time"})` };
      if (owner.state === "unknown") return { verdict: "keep", why: `${owner.why} (${said}${phase})` };
      return {
        verdict: "take",
        why: isBox
          ? `${owner.why}, so the test that cut it finished or was killed before it could retire it (${said}${phase})`
          : `${owner.why}, so its landing finished or was killed before it could remove it (${said}${phase})`,
        by: `record ${record.from}`,
      };
    }

    // A CUT THAT NEVER STARTED: no record and NOTHING in it. `mkdtemp` makes the directory, the record is written
    // microseconds later, and the clone fills it after that - so an empty directory that has stood here for a minute
    // is the leftover of a process that died inside that window. It holds nothing, which is why it is not the
    // "unknown tree" the record rule protects: there is no work in it to lose. The minute is what keeps a cut that is
    // starting this instant from being read as a dead one.
    let entries = null;
    try {
      entries = readdirSync(at);
    } catch {
      entries = null;
    }
    if (entries && entries.length === 0) {
      const age = quietAge(at);
      if (age.quietMs >= 60 * 1000) {
        return { verdict: "take", why: "an empty leftover with no record - nothing was ever written into it, so there is no work in it to keep", by: "empty", age };
      }
      return { verdict: "keep", why: "empty and younger than a minute, which is what a cut that is starting right now looks like", age };
    }

    if (kind === "box") {
      if (legacyAge == null) {
        return {
          verdict: "keep",
          why: "a proving box with no owner record; pass --legacy-age <hours> to take boxes nothing has written to inside the bound",
        };
      }
      const age = quietAge(at);
      const holder = namedByALiveProcess(at);
      if (holder) return { verdict: "keep", why: `pid ${holder.pid} names it on its command line (${holder.line})`, age };
      if (age.quietMs < legacyAge * 3600 * 1000) {
        return { verdict: "keep", why: `no record; its newest write is ${hours(age.quietMs)} old, inside the ${legacyAge}h bound`, age };
      }
      return {
        verdict: "take",
        why: `legacy box: no owner record, its newest write is ${hours(age.quietMs)} old (past ${legacyAge}h) and no live process names it`,
        by: "legacy-age",
        age,
      };
    }

    // A LANDING TREE with no record: the only proof this host can make for it is that the checkout it shared its
    // objects with is GONE. A `--shared` clone cannot outlive its primary in any usable sense, and the landing that
    // cut it cannot be working in it - the tree is already broken, which is what `unable to normalize alternate
    // object path` is. Anything else is unknown, and unknown is kept.
    const primary = sharedPrimary(at);
    if (primary && !existsSync(primary)) {
      const age = quietAge(at);
      if (age.quietMs >= liveBoundMs) {
        return {
          verdict: "take",
          why: `no record, and it was cut from ${primary}, which no longer exists - a landing cannot be working in a tree whose objects are gone`,
          by: "shared-primary",
          age,
        };
      }
      return { verdict: "keep", why: `no record; its primary ${primary} is gone but it was written to ${hours(age.quietMs)} ago`, age };
    }
    if (legacyAge != null) {
      const age = quietAge(at);
      const holder = namedByALiveProcess(at);
      if (holder) return { verdict: "keep", why: `pid ${holder.pid} names it on its command line (${holder.line})`, age };
      if (age.quietMs >= legacyAge * 3600 * 1000) {
        return {
          verdict: "take",
          why: `legacy tree: no record, its newest write is ${hours(age.quietMs)} old (past ${legacyAge}h), its primary is still there and no live process names it`,
          by: "legacy-age",
          age,
        };
      }
    }
    return {
      verdict: "keep",
      why: `no record, and no attribution: ${
        primary ? `it was cut from ${primary}, which still exists` : "its alternates name no primary this tool can read"
      } - a scratch tree with no record is unknown, not garbage`,
    };
  };

  for (const name of names) {
    const at = path.join(rootPath, name);
    let st;
    try {
      st = lstatSync(at);
    } catch {
      continue;
    }
    report.scanned += 1;

    if (!st.isDirectory()) {
      // A record whose tree is gone is the one shape where the SIDECAR itself is the candidate: the landing finished
      // or was killed before the clone completed, or removed its tree and could not remove its note.
      if (!name.endsWith(RECORD_BESIDE_SUFFIX)) continue;
      report.records += 1;
      const target = path.join(rootPath, name.slice(0, -RECORD_BESIDE_SUFFIX.length));
      if (existsSync(target)) {
        report.kept.push({ path: at, kind: "record", why: "a record whose tree is still there; the tree's own verdict decides" });
        continue;
      }
      const hit = { path: at, kind: "record", why: "a landing record whose tree is not on disk any more", by: "stray-record", bytes: 0 };
      if (apply) {
        if (onTake) onTake(hit);
        try {
          rmSync(at, { force: true });
          report.taken.push(hit);
        } catch (e) {
          report.kept.push({ ...hit, why: `held (${(e && e.code) || "unknown"}), so its tree will be found by name again` });
        }
      } else {
        report.taken.push(hit);
      }
      continue;
    }

    const kind = name.startsWith(LANDING_TREE_FAMILY) && existsSync(path.join(at, ".git")) ? "tree" : "box";
    if (kind === "tree") report.trees += 1;
    else report.boxes += 1;
    const verdict = judge(at, kind);

    if (verdict.verdict === "keep") {
      const measured = sizes ? measureTree(at) : null;
      report.kept.push({ path: at, kind, why: verdict.why, bytes: measured ? measured.bytes : 0, measured: Boolean(measured) });
      if (measured) report.bytesKept += measured.bytes;
      continue;
    }

    const measured = measureTree(at);
    const hit = { path: at, kind, why: verdict.why, by: verdict.by, bytes: measured.bytes, files: measured.files };
    if (!apply) {
      report.taken.push(hit);
      report.bytesTaken += measured.bytes;
      continue;
    }
    // THE ORDER AT REMOVE TIME: the tree first, then the records. A tree the OS will not release keeps its record,
    // which is what lets the next sweep name it again rather than forget it.
    if (onTake) onTake(hit);
    let held = null;
    try {
      rmSync(at, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 });
      if (existsSync(at)) held = "still there after the delete";
    } catch (e) {
      held = (e && e.code) || (e && e.message) || "unknown";
    }
    if (held) {
      report.kept.push({ ...hit, why: `held (${held}) - a process still has a handle on it, and its record is kept so the next sweep can name it`, measured: true, bytes: measured.bytes });
      report.bytesKept += measured.bytes;
      continue;
    }
    clearLandingRecord(at);
    report.taken.push(hit);
    report.bytesTaken += measured.bytes;
  }

  report.ms = Date.now() - started;
  return report;
}

// ---------- the command ----------

export function formatSweepReport(report) {
  if (!report.ok) return [`sweep-landing-scratch: ${report.error}`];
  const out = [`sweep-landing-scratch: root ${report.root}`];
  out.push(
    `sweep-landing-scratch: scanned ${report.scanned} entries - ${report.trees} landing tree(s), ${report.boxes} proving box(es), ${report.records} sidecar record(s) - in ${report.ms} ms`,
  );
  const verb = report.apply ? "removed" : "would remove";
  for (const hit of report.taken) out.push(`${verb}: ${hit.path} (${mb(hit.bytes)}) - ${hit.why}`);
  for (const hit of report.kept) out.push(`keep: ${hit.path}${hit.measured ? ` (${mb(hit.bytes)})` : ""} - ${hit.why}`);
  out.push(
    report.apply
      ? `sweep-landing-scratch: removed ${report.taken.length} (${mb(report.bytesTaken)}), kept ${report.kept.length} (${mb(report.bytesKept)})`
      : `sweep-landing-scratch: ${report.taken.length} removable (${mb(report.bytesTaken)}), ${report.kept.length} kept - a dry run; pass --apply to remove`,
  );
  if (report.legacyAge != null) {
    out.push(`sweep-landing-scratch: --legacy-age ${report.legacyAge}h was given, so an entry with no owner record was judged by the age bound alone`);
  }
  return out;
}

/** The one line a run prints when it linked installed packages into its throwaway tree, or null when it linked none. */
function depsLine(deps) {
  if (!deps || !Array.isArray(deps.linked) || !deps.linked.length) return null;
  const bad = deps.errors && deps.errors.length ? `; ${deps.errors.length} could not be linked` : "";
  return `linked ${deps.linked.length} installed node_modules into the throwaway tree (dependencies are not content; the tree still carries only the commit)${bad}`;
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
    // WHICH FILE THE REBASE STOPPED ON (bug 20, requirement 2; queue row 1632). git prints "CONFLICT (content): Merge
    // conflict in <path>" - and the sentence this returns used to keep the last two stderr lines, which are the advice
    // footer, so a refusal a person had to act on named a commit and no file. The unmerged paths are read from the
    // stopped tree, which is the authority whatever git's own output looks like, and the tree is named in the red so
    // the conflict can be looked at rather than guessed at.
    const unmerged = (git(made.dir, ["diff", "--name-only", "--diff-filter=U"]) || "")
      .split("\n")
      .map((at) => at.trim())
      .filter(Boolean);
    const said = String(res.stderr || res.stdout || "").trim().split("\n").filter(Boolean).slice(-2).join(" | ") || "git rebase failed";
    return { ok: false, dir: made.dir, box: made.box, conflict: true, paths: unmerged, error: said };
  }
  return {
    ok: true,
    dir: made.dir,
    box: made.box,
    deps: made.deps,
    sha: git(made.dir, ["rev-parse", "HEAD"]),
    tree: git(made.dir, ["rev-parse", "HEAD^{tree}"]),
  };
}

/**
 * Run one test file with the RUNNER THE REPOSITORY DECLARES for it, or the recorded fallback when it declares none
 * (queue row 1585), and record WHICH RUNNER, WHICH RULE MATCHED and WHICH RULE CHOSE THE RUNNER (queue row 1577): the
 * counts alone could not tell a reader what ran the file or why the receipt counted it as a test. A TypeScript file is
 * run by the program a package.json script names it with (`tsx --test`, `vitest run`, ...), with this tool's own
 * `node --test` only as the fallback - recorded as `runner_fallback` - and a file whose declared runner is not
 * installed is RED with the script named, never quietly run by something else. A bound sits on the child AND on node's
 * own per-test clock, so a wedged file is a red with a name rather than a hang.
 */
export function runTestFile(worktree, rel, { timeoutS = TEST_BOUND_S, plan = null } = {}) {
  const chosen = plan || runnerPlan({ worktree, rel });
  const file = path.join(worktree, rel);
  const who = {
    runner: chosen.runner || null,
    runner_why: chosen.runner_why || null,
    matched: chosen.matched || null,
    runner_rule: chosen.runner_rule || null,
    runner_fallback: Boolean(chosen.runner_fallback),
    runner_declared_by: chosen.runner_declared_by || null,
    runner_script_text: chosen.runner_script_text || null,
    runner_glob: chosen.runner_glob || null,
  };
  if (!existsSync(file)) {
    return { path: rel, ok: false, ran: false, why: "the file is not in the tree the change carries", pass: null, fail: null, ms: 0, ...who };
  }
  if (!chosen.runner) {
    return { path: rel, ok: false, ran: false, why: chosen.runner_why || "no runner", pass: null, fail: null, ms: 0, ...who };
  }
  // A DECLARED RUNNER THIS TREE DOES NOT CARRY IS RED, not a fallback: the repository asked for it by name, and a file
  // run by a different runner than the one that declares it says nothing about the branch (queue row 1585).
  if (!chosen.exec) {
    return { path: rel, ok: false, ran: false, why: chosen.error || `the ${chosen.runner} runner could not be found in the tree`, pass: null, fail: null, ms: 0, ...who };
  }
  // THE CHILD IS NOT INSIDE THE PARENT'S TEST RUN. When this tool is called from a test (this repo's own suite does
  // exactly that), the process it runs in carries node's test-runner context in the environment, and a `node --test`
  // child that inherits it answers "run() is being called recursively within a test file. skipping running files" and
  // runs nothing - a green-looking skip that is really a red. The context is stripped, and nothing else is: NODE_OPTIONS
  // and the rest of the environment are the run's own.
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  for (const key of Object.keys(env)) if (/^NODE_TEST/i.test(key)) delete env[key];
  // THE INSTRUMENT IS NAMED TO THE CHILD (queue row 1760). A touched test that walks a tree - or a tool it calls - must
  // be able to tell the pre-flight's own box, the landing's clone and the receipts directory from the work it is
  // judging, and guessing from a name is the accident this row is about. The inventory is exact: the roots, the
  // families, and this run's own box, handed over in the environment so no walker has to re-derive them.
  env.WAG_LANDING_SCRATCH = JSON.stringify(
    scratchInventory({ boxes: [worktree], stateDir: resolveStateDir() }),
  );
  const args = [...(chosen.args || [])];
  // node's own per-test clock is a flag of the runner node and tsx both forward; vitest, jest and mocha have their own
  // clocks and reject it, so it is given only to a node-flavoured runner.
  if (chosen.nodeFlavored !== false) args.push(`--test-timeout=${Math.max(1000, timeoutS * 1000)}`);
  args.push(rel);
  const started = Date.now();
  const res = spawnSync(chosen.exec, args, {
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
  // AN UNRESOLVED MODULE IMPORT IS NOT A FAILING TEST (queue row 1588). A file run by this tool's FALLBACK runner can
  // read ERR_MODULE_NOT_FOUND or ERR_UNSUPPORTED_DIR_IMPORT because node's resolver refuses what the repository's own
  // loader resolves - an extensionless TypeScript import (`import ... from "./google-keys"`) or a directory import.
  // That is still RED, because the file is unproved, but it is a RUNNER MISMATCH and the receipt must say so: the row
  // this fixes read as a broken test when nothing was wrong with the test at all. A file run by a repository's OWN
  // runner that cannot resolve its own import is a genuine failure and is left as one.
  const importFailure = (() => {
    if (ok || !chosen.runner_fallback) return null;
    const code = /\b(ERR_MODULE_NOT_FOUND|ERR_UNSUPPORTED_DIR_IMPORT|ERR_UNKNOWN_FILE_EXTENSION|ERR_PACKAGE_PATH_NOT_EXPORTED)\b/.exec(out);
    if (!code) return null;
    const spec = /(?:Cannot find module|Directory import|Unknown file extension|Cannot find package)\s+'?([^'\r\n]+?)'?(?:\s+imported from|\s+is not supported|$)/m.exec(out);
    return { code: code[1], spec: spec ? spec[1].trim() : null };
  })();
  const failureKind = ok ? null : importFailure ? "runner" : "test";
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
  const mismatch = importFailure
    ? `RUNNER MISMATCH, not a failing test: the fallback runner ${chosen.runner} cannot resolve ${importFailure.spec ? `'${importFailure.spec}'` : "an import"} (${importFailure.code}), and the repository declares no runner that names this file, so the file is UNPROVED here - not red because a test failed`
    : null;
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
    failure_kind: failureKind,
    import_failure: importFailure || null,
    why: ok ? null : timedOut ? `did not finish inside ${timeoutS}s` : mismatch || failure,
    ...who,
  };
}

/**
 * Run a set of test files inside one worktree, bounded per file and for the phase. A file the budget cannot reach is
 * RED and named - fail closed - because "not run" is not green.
 */
export function runTests({ worktree, files = [], timeoutS = TEST_BOUND_S, budgetS = 900, onLine = () => {} } = {}) {
  const tests = [];
  const started = Date.now();
  for (const rel of files) {
    const spent = (Date.now() - started) / 1000;
    if (spent >= budgetS) {
      tests.push({ path: rel, ok: false, budget: true, ran: false, pass: null, fail: null, why: `the ${budgetS}s test budget was spent` });
      continue;
    }
    const bound = Math.max(10, Math.min(timeoutS, budgetS - spent));
    // THE RUNNER AND THE RULES, PRINTED BEFORE THE RUN (queue rows 1577 and 1585): a reader of the receipt must be
    // able to see what will run the file, why the matcher counted it as a test, and - when it is not the repository's
    // own runner - that this run is the FALLBACK.
    const plan = runnerPlan({ worktree, rel });
    const how = plan.runner ? `via ${plan.runner}` : "with no runner";
    const why = plan.matched ? `matched by ${plan.matched}` : "named explicitly";
    const rule = plan.runner_rule ? `; ${plan.runner_rule}` : "";
    const fallback = plan.runner_fallback ? " [FALLBACK]" : "";
    onLine(`landing-receipt: running ${rel} ${how} (bound ${Math.round(bound)}s)${fallback} - ${why}${rule}`);
    tests.push(runTestFile(worktree, rel, { timeoutS: Math.round(bound), plan }));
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
export function judgeReports({ repo, pagePaths = [], mergeCommit = null, base = null, ref = null, noReleaseLine = false } = {}) {
  const pages = (pagePaths || []).filter(isReportPage);
  if (!pages.length) return { judged: false, ok: true, pages: [], findings: [], why: "the PR touched no page under docs/reports" };
  if (!mergeCommit) return { judged: true, ok: false, pages, findings: pages.map((p) => ({ path: p, message: `${p} cannot be judged: the PR names no merge commit` })) };
  // The base is the branch the page LANDED ON, not the commit before the merge: the release that carries a page is
  // often tagged at the merge commit or after it, and a base of `mergeCommit^1` stops the first-parent walk one
  // commit too early to see its own tag. `changedPages` then reads an empty range (the merge is an ancestor of the
  // base), so the `undeclared` rule cannot misfire on the pages that landed after this one.
  const read = checkReportVersions({ root: repo, ref: ref || mergeCommit, base: base || `${mergeCommit}^1`, limit: 0, noReleaseLine });
  if (read.code === 2) {
    return { judged: true, ok: false, pages, findings: pages.map((p) => ({ path: p, message: `${p} could not be judged - ${read.error}` })), error: read.error };
  }
  const wanted = new Set(pages);
  const findings = (read.findings || []).filter((f) => wanted.has(f.path));
  const claims = (read.claims || []).filter((c) => wanted.has(c.path));
  // A touched page the check makes no statement about (no field, and not added by a version-writing change) is not a
  // finding of that tool - but "the field matches the release that carries it" is unproved for it, and this gate is
  // fail-closed, so it is named here rather than passed. IN A REPOSITORY WITH NO RELEASE LINE that requirement is
  // what the repository has declared it cannot meet (queue row 1563): the page is judged by the release-line rule
  // instead, and the receipt says which mode judged it and why.
  if (read.mode === "release") {
    const spokeFor = new Set([...claims.map((c) => c.path), ...findings.map((f) => f.path)]);
    for (const p of pages) {
      if (!spokeFor.has(p)) {
        findings.push({
          path: p,
          message: `${p} carries no landing-version field, so the release that carries it cannot be compared - add <meta name="landing-version" content="<version>"> to its head`,
        });
      }
    }
  }
  return {
    judged: true,
    ok: findings.length === 0,
    pages,
    claims,
    findings,
    mode: read.mode || "release",
    version: read.version || null,
    version_source: read.versionSource || null,
    declared_by: read.declaredBy || null,
    why: read.why || null,
    ref: read.ref || mergeCommit,
  };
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
  timeoutS = TEST_BOUND_S,
  budgetS = 900,
  stateDir = null,
  row = null,
  phase = "auto",
  prJson = null,
  gh = null,
  repoKey = null,
  prSource = "auto",
  bitbucket = null,
  noReleaseLine = false,
  now = () => new Date().toISOString(),
  onLine = () => {},
} = {}) {
  const at = now();
  const say = (line) => onLine(line);
  // THE RECEIPT MEASURES ITSELF (queue row 1768): a landing's cost was quoted as "about ten minutes" with nothing in
  // the receipt saying where the minutes went, which is why the first fix considered was the wrong one. Each phase is
  // timed from the end of the previous one, the segments are written into the receipt as `timing`, and the printed
  // receipt names them. A phase that did not run is absent rather than zero, so the line never claims a step that the
  // phase did not take.
  const clock = { started: Date.now(), at: Date.now(), phases: [] };
  const lap = (phase) => {
    const t = Date.now();
    clock.phases.push({ phase, ms: t - clock.at });
    clock.at = t;
  };
  const root = repo || repoRootOf(process.cwd());
  if (!root || !existsSync(root)) {
    return { ok: false, code: 2, error: "not inside a git repository, and no --repo was named", receipt: null, path: null };
  }
  const state = stateDir || resolveStateDir();
  const redsEarly = [];
  let record = null;
  // THE REPOSITORY THE RECEIPT IS KEYED BY (queue row 1563). The record's own url is the strongest answer; the
  // checkout's origin is next; --repo-key names it for a clone whose remote is a filesystem path (a fixture) or for a
  // repository that keeps its PRs on another host - but it is not an override of a checkout that names another
  // repository, because the files compared here come from the checkout (see the refusal below).
  const source = String(prSource || "auto").trim().toLowerCase();
  // THE REPOSITORY THIS RUN NAMES, AND THE CHECKOUT IT IS STANDING IN (queue row 1735). `--repo-key` is the caller
  // naming the repository the PR lives in; the checkout's origin is the next evidence. When both name one and they
  // disagree, NOTHING is read and nothing is written: every blob this tool compares comes from the checkout, so a
  // receipt keyed to another repository would be a red or a green about a repository no file of which was read - which
  // is how a run from the panel checkout wrote two RED receipts against agent-worktree-gui's #86 and #37 for a brief
  // that named IA/n8n-workflow. The refusal names both, and the flag that settles it.
  const explicitRepo = normaliseRepoName(repoKey);
  const originRepo = repoKeyOfTree(root);
  if (explicitRepo && originRepo && !sameRepo(explicitRepo, originRepo)) {
    return {
      ok: false,
      code: 2,
      error:
        `--repo-key names ${explicitRepo} but the checkout ${root} is ${originRepo} (its origin), and a receipt keyed to one ` +
        `repository cannot compare another's files - nothing was read and no receipt was written. Run it from the ${explicitRepo} ` +
        `checkout (--repo <path> to that checkout, which is also the directory the pull request is read in), or pass ` +
        `--repo-key ${originRepo} for the repository this checkout really is`,
      receipt: null,
      path: null,
    };
  }
  const namedRepo = explicitRepo || originRepo || null;
  if (prJson) {
    try {
      record = normalisePr({ ...JSON.parse(readFileSync(prJson, "utf8")), source: "file" });
    } catch (e) {
      return { ok: false, code: 2, error: `the PR record ${prJson} could not be read - ${String((e && e.message) || e)}`, receipt: null, path: null };
    }
  } else {
    const wantsBitbucket = source === "bitbucket";
    const bitbucketRead = () => {
      const named = bitbucket && (bitbucket.repo || (bitbucket.project && bitbucket.slug ? `${bitbucket.project}/${bitbucket.slug}` : null));
      const target = bitbucketTarget({
        repoName: named || namedRepo,
        baseUrl: bitbucket && bitbucket.baseUrl,
        token: bitbucket && bitbucket.token,
      });
      if (!target.ok) return { ok: false, error: target.error };
      try {
        return { ok: true, record: readPrBitbucket(target, pr), target };
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      }
    };
    if (wantsBitbucket) {
      const got = bitbucketRead();
      if (!got.ok) return { ok: false, code: 2, error: `the pull request could not be read - ${got.error}`, receipt: null, path: null };
      record = got.record;
    } else {
      try {
        record = readPr(gh || ghRunner({}), pr, { repo: explicitRepo, cwd: root });
      } catch (e) {
        // `gh` reads GitHub only. A checkout whose PR lives on Bitbucket is read natively when the token is set, and
        // the fallback is said out loud rather than hidden behind gh's error.
        const got = bitbucketRead();
        if (got.ok) {
          say(`landing-receipt: gh could not read PR #${pr}, so it was read from Bitbucket (${got.target.project}/${got.target.slug})`);
          record = got.record;
        } else {
          const why = String((e && e.stderr) || (e && e.message) || e).trim().split("\n")[0] || "unknown error";
          const extra = got.error && !/BITBUCKET_SEFL_TOKEN is not set/.test(got.error) ? `; the Bitbucket read answered: ${got.error}` : "";
          return { ok: false, code: 2, error: `the pull request could not be read - ${why}${extra}. A Bitbucket PR is read with --pr-source bitbucket and BITBUCKET_SEFL_TOKEN, or handed in with --pr-json (the recipe is in --help)`, receipt: null, path: null };
        }
      }
    }
  }
  // THE RECORD MUST BELONG TO THE REPOSITORY THIS RUN NAMED (queue row 1735). gh answers for the checkout it ran in and
  // a stand-in answers whatever it was built to; when the answer names another repository than the one this run named,
  // the receipt would be keyed to a repository whose files were never read. Refused by name, with both repositories in
  // the sentence, rather than written as a red about the wrong PR.
  const recordNumber = record.number || Number(pr) || null;
  lap("pr-record");
  if (namedRepo && record.repo && !sameRepo(record.repo, namedRepo)) {
    return {
      ok: false,
      code: 2,
      error:
        `the pull request read for PR #${recordNumber ?? "<n>"} belongs to ${record.repo}, not to ${namedRepo}, which is the repository this run ` +
        `named - the receipt would be keyed to ${namedRepo} while every file it compared came from ${record.repo}, so nothing was written. ` +
        `Run it from the ${namedRepo} checkout (--repo <path>, which is also the directory the PR is read in), or pass --repo-key ${record.repo} ` +
        `if this checkout is the one the receipt is for`,
      receipt: null,
      path: null,
    };
  }
  const number = record.number || Number(pr) || null;
  if (!number) return { ok: false, code: 2, error: "no pull request number was given and the record names none", receipt: null, path: null };
  const mode = phase === "auto" ? (record.merged ? "post" : "pre") : phase;
  // The repository the receipt is keyed by, now that the record may have answered it.
  const repoName = record.repo || namedRepo || null;
  const baseRef = `refs/remotes/${remote}/${base}`;
  // A merged Bitbucket PR carries no merge commit in its record: find it on the base by the merge subject the
  // instance writes. Done after the fetch below, when the base ref is current.
  const findsMergeCommit = Boolean(record.merged && !record.mergeCommit && record.source === "bitbucket");

  say(`landing-receipt: PR #${number}${repoName ? ` (${repoName})` : ""} reads ${record.state || "unknown"} - the ${mode === "pre" ? "pre-flight" : "post-merge proof"} runs`);

  if (fetch) {
    const fetched = spawnSync("git", ["-C", root, "fetch", "--prune", remote, base], {
      encoding: "utf8",
      timeout: 120000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    if (fetched.status !== 0) redsEarly.push(`the fetch of ${remote}/${base} failed - ${String((fetched.stderr || "").trim().split("\n")[0] || "git fetch failed")}`);
  }
  lap("fetch");
  if (!gitOk(root, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`])) {
    return { ok: false, code: 2, error: `${baseRef} cannot be read in ${root}, so nothing at main can be compared`, receipt: null, path: null };
  }
  const mainCommit = git(root, ["rev-parse", baseRef]);
  // A MERGED BITBUCKET PR'S MERGE COMMIT, FOUND BY ITS SUBJECT ON THE BASE (queue row 1563). Bitbucket's PR record
  // carries no merge commit id, and `toRef.latestCommit` is the target it had BEFORE the merge, so the commit that
  // carried the PR is found the way the hand-built records found it - on the base's first-parent history, by the
  // subject the instance writes. Not found is not a green: the verdict below names the missing merge commit.
  if (findsMergeCommit) {
    const [project, slug] = String(repoName || "").split("/");
    const found = mergeCommitBySubject(root, { baseRef, number, project, slug });
    if (found) {
      record = { ...record, mergeCommit: found, mergeCommitFrom: "merge subject on the base" };
      say(`landing-receipt: the merge commit is ${SHORT(found)}, found by its merge subject on ${remote}/${base}`);
    } else {
      redsEarly.push(
        `PR #${number} reads MERGED but no commit on ${remote}/${base} carries the merge subject for it` +
          ` ("Merge pull request #${number} in ${repoName || "<project>/<repo>"} ..." or a squash's "(pull request #${number})"),` +
          ` so nothing on main can be attributed to it - fetch the base, or hand the record in with --pr-json naming the merge commit`,
      );
    }
  }
  // LAYER 3, AT THE START: finish what a hard-killed earlier run could not. It never touches a box whose owner is
  // alive, so a verifier running beside this one is left alone. Best effort: a sweep that cannot read the list is a
  // line in the log, never a refusal of this run.
  try {
    const swept = sweepSandboxes(root);
    if (swept.removed.length || swept.pruned.length) say(`landing-receipt: swept ${swept.removed.length + swept.pruned.length} stale verifier box(es) from an earlier run`);
  } catch (e) {
    say(`landing-receipt: the stale-box sweep could not run - ${String((e && e.message) || e).split(String.fromCharCode(10))[0]}`);
  }
  lap("sweep");
  const previous = readReceipt(state, number, repoName);
  lap("receipt-read");
  // The base the receipt names is the one the tests were run against: reading it AFTER a merge would name the merge
  // commit itself, and a reader comparing "base tested" with "merge parent" would then be comparing a commit with
  // itself. `main_commit` is what main reads now; `base_commit` is what the pre-flight rebased onto.
  //
  // A PRE-FLIGHT NAMES THE BASE IT REBASED ONTO, NEVER AN EARLIER RUN'S (queue row 1598, bug #13). This used to take
  // `previous.base_commit` whenever a receipt already existed, which was right for the post-merge proof and wrong for
  // the second pre-flight a moved base forces: the record would say the old base while the tests had run on the new
  // one, and the lander comparing the two would see a quiet base that was not quiet. The pre branch below re-reads
  // the ref immediately before it rebases; the post proof keeps the pre-flight's base, which is the one that was
  // tested.
  let baseCommit = previous && previous.base_commit ? previous.base_commit : mainCommit;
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
  let verified = {};
  let verifiedParent = null;
  let testsRan = 0;
  let testsReused = 0;
  let runReason = null;
  let depsLinked = null;

  if (mode === "pre") {
    // ---- THE ONE TEST RUN: the throwaway rebase onto current main ----
    if (!tip) {
      redsEarly.push("the branch tip is not in this clone, so the content main would contain cannot be built");
    } else {
      // THE BASE THIS RUN REBASES ONTO, read here and not earlier: it is what the receipt NAMES, and a second
      // pre-flight after a moved base must name the new base (queue row 1598, bug #13) - `previous.base_commit`
      // belongs to the run before this one. `git` answers null on failure, so this never invents a base.
      baseCommit = git(root, ["rev-parse", baseRef]) || mainCommit;
      const rebased = rebaseOnto({ repo: root, tip, baseRef, timeoutS: Math.max(60, Math.min(timeoutS, budgetS)) });
      lap("rebase");
      try {
        if (!rebased.ok) {
          // THE RED NAMES THE FILE, NOT ONLY THE COMMIT (bug 20, requirement 2; queue row 1632). "Could not apply
          // d166017 ... feat: the capability..." is a stop a person cannot act on without opening the tree; the
          // unmerged paths from the stopped rebase and the tree they are in are the part that makes it actionable.
          const over = Array.isArray(rebased.paths) ? rebased.paths : [];
          // WHICH TREE, WHICH PHASE (queue row 1760). The path a conflict is found in is the pre-flight's own
          // throwaway worktree, and a reader who is handed it without that name goes looking for a checkout that does
          // not exist. The sentence now says which instrument it is and that it is collected, so the file and the phase
          // are the actionable half.
          const ownBox = ownScratch(rebased.dir);
          redsEarly.push(
            `the branch does not rebase cleanly onto ${remote}/${base}${over.length ? ` over ${over.join(", ")}` : ""} - ${rebased.error}. ` +
              (over.length
                ? `The conflict is in ${over.length === 1 ? over[0] : "those files"} as the throwaway rebase tree ${rebased.dir} carries it` +
                  (ownBox.own ? ` (${ownBox.why}; phase: ${ownBox.phase}, and the box is discarded whatever this answer is)` : "") +
                  ". "
                : "") +
              `That content is what main would contain, so it cannot be proved, and land:pr's rebase merge would refuse it too - rebase the branch and run this again`,
          );
        } else {
          testedSha = rebased.sha;
          testedTree = rebased.tree;
          testedFrom = "throwaway rebase onto origin/main";
          // A REBASE THAT REPLAYED NOTHING IS NOT THE BRANCH'S CONTENT (queue row 1585). When the branch is ALREADY
          // MERGED, its tip is an ancestor of main, `git rebase` says "up to date" and leaves HEAD at the base - so
          // the rebased head IS main. A later post-merge proof that compared a touched blob against it would be
          // comparing this landing's merge commit with a main that has moved on for OTHER landings: measured on
          // CITDEV/sales-territory-poc PR 13, whose `scripts/package.json` read RED against PR 14's edit of the same
          // file while the merge had carried it byte for byte. The comparand falls back to the branch tip, which is
          // the content the landing actually carried, and the receipt says which and why.
          const rebaseSha = rebased.sha;
          if (mainCommit && rebaseSha === mainCommit) {
            testedSha = tip;
            testedTree = git(root, ["rev-parse", `${tip}^{tree}`]);
            testedFrom = `the branch tip - the rebase onto ${remote}/${base} was a no-op because the branch is already in main, so the rebased head is main itself and says nothing about this PR's content`;
          }
          const linked = depsLine(rebased.deps);
          if (linked) say(`landing-receipt: ${linked}`);
          depsLinked = rebased.deps && rebased.deps.linked && rebased.deps.linked.length ? rebased.deps.linked : null;
          // THE BLOBS THIS RUN VERIFIED, RECORDED AS CONTENT (bug 21): every touched file at the tested commit, so the
          // post proof compares the merge against bytes rather than re-reading a commit a rebase can rewrite or a gc
          // can collect. `verified_parent` is the commit the PR's diff is taken against - the patch a same-file
          // parallel landing is proved with, without re-deriving the base from a moved ref.
          verified = verifiedBlobs(root, testedSha, record.files);
          verifiedParent = testedSha ? git(root, ["rev-parse", "--verify", "--quiet", `${testedSha}^`]) : null;
          const blobs = testBlobs(root, testedSha, testFiles);
          const reuse = testFiles.length ? reusableTests({ previous, blobs, testedTree }) : null;
          if (reuse) {
            tests = reuse;
            testsReused = reuse.length;
            runReason = `the same content was already tested at ${SHORT(previous.tested_sha || rebaseSha)} - the counts are reused, no process started`;
            say(`landing-receipt: ${runReason}`);
          } else if (testFiles.length) {
            tests = runTests({ worktree: rebased.dir, files: testFiles, timeoutS, budgetS, onLine: say });
            testsRan = tests.filter((t) => t.ran !== false).length;
            runReason = `the touched tests were run once, on the rebase of the branch onto ${remote}/${base} at ${SHORT(baseCommit)} (tested commit ${SHORT(rebaseSha)})`;
          } else {
            runReason = `the PR touched no file the matcher counts as a test (${TEST_CONVENTIONS.join("; ")}), so no worktree was made for tests and no process started`;
          }
        }
      } finally {
        if (rebased && rebased.dir) dropWorktree(root, rebased);
      }
      lap("tests");
    }
  }

  // ---- the touched files against the MERGE COMMIT'S OWN TREE ----
  //
  // THE RIGHT-HAND SIDE IS THE MERGE COMMIT, NEVER THE MOVING origin/main TIP (queue row 1573). A landing renders
  // CHANGELOG.md in a docs commit of its own after every merge, so a compare against "main as it reads now" reddens
  // every older landing the moment the next render lands - a claim that could only hold for the seconds between one
  // merge and the next landing. The merge commit is fixed for the life of the receipt, so the comparison answers the
  // question the receipt exists for: did the merge carry what was tested?
  //
  // AND THE FILES THE LANDING WRITES ITSELF ARE EXCLUDED BY NAME (lib/landing-receipt.js `LANDING_OWNED_PATHS`). The
  // branch's copy of CHANGELOG.md, and of package.json's version line, is never the copy the merge keeps, so comparing
  // them reddens a landing that lost nothing (PR #1669: CHANGELOG.md alone red while the other eight touched files
  // matched byte for byte). They are not dropped silently: each one goes into the receipt's
  // `excluded` array with its reason and both blobs, and `counts.files_excluded` keeps it out of a "n/n identical"
  // claim - a receipt that left a path out has to say so in a field a reader can grep.
  const files = [];
  const excluded = [];
  const parallel = [];
  let comparand = null;
  let comparandFrom = null;
  let comparandExists = false;
  let verifiedFrom = null;
  let verifiedMap = {};
  let testedResolved = { sha: null, how: null, own: [], introduced: [] };
  if (mode === "post" && record.merged && record.mergeCommit) {
    const picked = comparandFor({ testedSha, previous, tip });
    comparand = picked.sha;
    comparandFrom = picked.from;
    // A REMEMBERED SHA IS NOT EVIDENCE UNTIL IT IS READ (bug 21): the pre-flight's rebase is never pushed, so a clone
    // may not carry it, and a rebase rewrites it. `comparandExists` says whether the commit can be read HERE, and the
    // blobs below are what the proof actually uses.
    comparandExists = Boolean(comparand && gitOk(root, ["rev-parse", "--verify", "--quiet", `${comparand}^{commit}`]));
    // THE BLOBS THE PRE-FLIGHT VERIFIED, CARRIED IN THE RECEIPT (bug 21). Content-addressed: the same bytes are the
    // same sha in every clone, every phase, and after any rebase or gc. Every touched path must be in the recorded
    // map (an absent path is recorded as null) or the older, commit-based read is used.
    const recorded = previous && previous.verified_blobs && typeof previous.verified_blobs === "object" ? previous.verified_blobs : null;
    const holds = Boolean(recorded && record.files.every((rel) => Object.prototype.hasOwnProperty.call(recorded, rel)));
    verifiedFrom = holds ? "the blobs an earlier receipt verified" : comparandExists ? "the tested commit's blobs, re-read" : "none";
    verifiedMap = holds ? recorded : comparandExists ? verifiedBlobs(root, comparand, record.files) : {};
    // THE BRANCH TIP THE PRE-FLIGHT TESTED, RESOLVED (bug 21): the commits this merge introduced are the replayed
    // branch, so the tested content's home is found by ancestry rather than by a sha a rebase has rewritten. Never
    // used as the comparand itself - a replayed commit sits on the MOVED base, so its blobs already carry the
    // parallel landing - but it says where the tested diff now lives and which commits are this landing's own.
    testedResolved = resolveTestedCommit({ repo: root, tested: comparand, mergeCommit: record.mergeCommit, tip });
    // THE FORK POINT THE PR'S DIFF IS TAKEN AGAINST: the tested commit's own ancestry, never the rebased one's.
    const testedRef = comparandExists ? comparand : testedResolved.sha || tip || null;
    const forkBase = testedRef ? git(root, ["merge-base", testedRef, `${record.mergeCommit}^1`]) : null;
    // THE COMMITS THIS LANDING BROUGHT, never named as a parallel landing: everything the merge introduced but the
    // merge commit itself (which is skipped by name in `landingsTouching`).
    const own = testedResolved.own || [];
    for (const rel of record.files) {
      const merged = blobAt(root, record.mergeCommit, rel);
      const owned = landingOwnedWhy(rel);
      const want = holds ? (Object.prototype.hasOwnProperty.call(recorded, rel) ? recorded[rel] : null) : comparandExists ? blobAt(root, comparand, rel) : null;
      if (owned) {
        files.push(fileVerdict({ path: rel, tip: want, main: merged, excluded: owned }));
        excluded.push({ path: rel, why: owned, tip: want, merge: merged });
        continue;
      }
      if (!holds && !comparandExists) {
        files.push({ path: rel, tip: null, merge: merged, ok: false, why: "no tested commit and no branch tip to compare with" });
        continue;
      }
      if (want === merged) {
        files.push(fileVerdict({ path: rel, tip: want, main: merged }));
        continue;
      }
      // THE SAME FILE, A PARALLEL LANDING (bug 21). Whole-file equality can only hold when nothing else touched the
      // file. The PR's own change is proved present by applying its diff onto the merge parent; the landing that
      // touched the same file is named, so the answer is never a bare RED.
      const proof = applyPrChange({
        repo: root,
        baseBlob: forkBase ? blobAt(root, forkBase, rel) : null,
        prBlob: want,
        mainBlob: blobAt(root, `${record.mergeCommit}^1`, rel),
      });
      const landings = landingsTouching({ repo: root, rel, mergeCommit: record.mergeCommit, forkBase, own });
      const verdict = fileVerdict({ path: rel, tip: want, main: merged });
      // A RESOLUTION IS GREEN (bug 21): the PR's own change is present byte for byte, and the file's remaining
      // difference is the parallel landing's. A proof that fails is RED, and the landing is named in the sentence.
      if (proof.ok && proof.sha === merged) files.push({ ...verdict, ok: true, resolved: { how: proof.how, base: forkBase }, parallel: landings });
      else files.push({ ...verdict, ok: false, proof: { how: proof.how }, parallel: landings });
      if (landings.length) parallel.push({ path: rel, landings });
    }
  }

  // ---- the tests after the merge: reused when the merge carries the tested tree, re-run when main moved ----
  lap("file-compare");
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
            const linked = depsLine(worktree.deps);
            if (linked) say(`landing-receipt: ${linked}`);
            depsLinked = worktree.deps && worktree.deps.linked && worktree.deps.linked.length ? worktree.deps.linked : null;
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
      runReason = `the PR touched no file the matcher counts as a test (${TEST_CONVENTIONS.join("; ")}), so no worktree was made and no process started`;
    }
  }

  // ---- (d) the pages, through the rule's own tool ----
  lap("post-tests");
  // Judged at the BASE'S TIP, not at the merge commit: the landing's number is written one commit above the merge
  // (row 1577), so the merge commit declares the number the landing raised FROM. The tip's first tag that ships the
  // page is the release that carries it, which is the comparison the rule wants.
  const tipRef = git(root, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`]) || record.mergeCommit;
  const reports = mode === "post" ? judgeReports({ repo: root, pagePaths: record.files, mergeCommit: record.mergeCommit, base: baseRef, ref: tipRef, noReleaseLine }) : { judged: false, ok: true, pages: [], findings: [], why: "the page's release is read after the merge, when the release tag exists" };
  lap("reports");

  const verdict = landingVerdict({ pr: record, files, tests, reports, phase: mode, comparand });
  for (const why of redsEarly) verdict.reds.unshift({ kind: mode === "pre" ? "rebase" : "git", path: null, message: why });
  const ok = verdict.ok && redsEarly.length === 0;

  const blobs = testedSha ? testBlobs(root, testedSha, testFiles) : {};
  const receipt = {
    schema: RECEIPT_SCHEMA,
    phase: mode,
    // WHERE THE MINUTES WENT (queue row 1768), measured by this run rather than inferred by the next reader: the
    // segments between the receipt's own laps, in the order they ran, plus the wall time to here. The test files' own
    // milliseconds are in `tests[].ms`, so a phase that is the touched tests can be seen as exactly that.
    timing: { total_ms: Date.now() - clock.started, phases: clock.phases },
    row: Number(row) > 0 ? Math.trunc(Number(row)) : (previous && Number(previous.row) > 0 ? Number(previous.row) : null),
    pr: number,
    // THE REPOSITORY AND THE NUMBER ARE THE KEY (queue row 1563): `pr-79.json` was one file for every repository's
    // PR 79, so a green in one could be read back as covering another. `repo` is also what the queue's door matches.
    repo: repoName,
    url: record.url,
    source: record.source || (prJson ? "file" : "gh"),
    state: record.state,
    merge_commit: record.mergeCommit,
    merge_commit_from: record.mergeCommitFrom || null,
    // WHAT THE BLOB COMPARE READ (queue row 1573), named so a reader never has to guess: `against` is always the
    // merge commit's own tree and never the moving origin/main tip, `ref` is that commit, `tip` is the commit the
    // left-hand blobs were read at, and `excluded` lists the paths the landing writes itself with the reason and the
    // two blobs that were therefore not compared. A green receipt with `excluded` entries is "every compared blob
    // matched", not "every touched blob matched".
    compare: {
      against: "merge_commit",
      ref: record.mergeCommit || null,
      tip: comparand || null,
      tip_from: comparandFrom || null,
      // WHETHER THE TESTED COMMIT COULD BE READ IN THIS CLONE (bug 21): the pre-flight's rebase is never pushed, so a
      // clone may not carry it. The blobs below are the evidence; this says whether the commit still is.
      tip_exists: comparandExists,
      verified: verifiedFrom,
      // THE COMMIT THE TESTED DIFF NOW LIVES IN, found by patch-id on the merge's ancestry: a rebase rewrites the sha,
      // and this is the rebased commit that carries the same diff. Null when no commit carries it.
      tested_resolved: testedResolved.sha || null,
      tested_resolved_from: testedResolved.how || null,
      excluded: excluded.map((one) => one.path),
      why: "read at the merge commit's own tree, so a render or a version write that lands after it cannot redden this receipt; the paths the landing writes itself are excluded by name and listed below; the left-hand side is the BLOB the pre-flight verified, which no rebase and no gc can move",
    },
    excluded,
    // THE CONTENT THE PRE-FLIGHT VERIFIED (bug 21), keyed by path with null for an absent file: a blob sha is the
    // bytes themselves, so a later run compares against it in any clone, after any rebase, without the tested commit.
    verified_blobs: mode === "pre" ? verified : verifiedMap,
    verified_from: mode === "pre" ? "the blobs this pre-flight verified" : verifiedFrom,
    verified_parent: verifiedParent || (previous && previous.verified_parent) || null,
    // THE FILES A PARALLEL LANDING ALSO TOUCHED (bug 21), each with the landing named: present for a file the
    // three-way apply proved and for one it could not, so a RED is never a bare RED and a GREEN says what it resolved.
    parallel,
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
    // WHAT COUNTS AS A TEST, AND THE RUNNER RULES THE RECEIPT APPLIED (queue rows 1577, 1585 and 1588): the conventions
    // this matcher applied, the runner a TypeScript file is given (the repository's own, read from the package.json
    // script that names it), the fallback this tool uses when the repository declares none, and the per-file
    // `runner_rule`, `runner_fallback`, `runner_script_text`, `runner_glob` and `runner_declared_by` fields each test
    // record carries.
    test_matcher: {
      conventions: TEST_CONVENTIONS,
      runner: "the repository's declared runner when a package.json script names the file or its glob expands to it, else node --test",
      runner_why: "the runner the repository already names for the file (tsx --test, vitest run, node --test --import tsx, jest, mocha) is kept, with the file appended; node --test runs it only when the repository declares none, and that file then carries runner_fallback: true",
      rules: [
        `a TypeScript or JSX test (.${[...DECLARED_RUNNER_EXTENSIONS].join(", .")}) is run by the program a script in the nearest package.json names the file with, else one that names its directory`,
        `a glob in a script's arguments is EXPANDED against the tree before coverage is decided: the receipt quotes the script text and the expansion, how many files the glob covered, and the rule that chose it (runner_glob.matched_count and runner_glob.rule)`,
        `a bare test or test:* script that runs a test runner and names no file at all is the repository's runner for a file no glob lists, recorded as runner_declared_by.names = "suite" so it never reads as a file match`,
        `node --test is the fallback for a file the repository declares no runner for, and the record says runner_fallback: true and names the rule that chose it`,
        `an unresolved module import (ERR_MODULE_NOT_FOUND, ERR_UNSUPPORTED_DIR_IMPORT, ERR_UNKNOWN_FILE_EXTENSION) under that fallback is a RUNNER MISMATCH, never a failing test: it is still RED, failure_kind is "runner", and the receipt says the file is unproved rather than broken`,
        `a declared runner this tree does not carry is RED with the script named, never quietly replaced by another runner`,
      ],
      fallback_runner: "node --test",
    },
    // THE EXPANSIONS THIS RECEIPT FOLLOWED (queue row 1588), one record per test file a glob covered: the script's own
    // text, the glob's token, every file it lists and the count. A reader can check the coverage without re-running
    // anything, and a file the glob no longer covers is a diff in this array on the next run.
    glob_expansions: tests
      .filter((t) => t && t.runner_glob)
      .map((t) => ({ path: t.path, script_text: t.runner_script_text, ...t.runner_glob })),
    test_runs: testsRan,
    test_reused: testsReused,
    // The node_modules links made into the throwaway tree (row 1577): dependencies are not content, and a receipt that
    // linked none (a repository with no installed packages) says `null` rather than an empty claim.
    deps_linked: depsLinked,
    run_reason: runReason,
    no_release_line: Boolean(noReleaseLine),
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

/**
 * THE SECOND SENTENCE A RED OWES WHEN IT NAMES THE INSTRUMENT (queue row 1760). A failing test's message can quote an
 * absolute path - the temp tree it ran in, the box a fixture cut, a receipt it read back - and a reader who takes that
 * path for the work goes looking for a defect that is not there. The red keeps its own text (a red is never softened);
 * this appends which instrument the path belongs to and which phase wrote it, or nothing at all when the message names
 * no path of this landing's own making.
 */
export function ownScratchNote(message, opts = null) {
  const text = String(message || "");
  const found = text.match(/(?:[A-Za-z]:[\\/]|\/)[^\s"',;)]+/g) || [];
  for (const candidate of found) {
    const got = ownScratch(candidate, opts || {});
    if (got.own) return ` [the path it names, ${candidate.replace(/\\/g, "/")}, is ${got.why}; phase: ${got.phase || "unknown"} - not content this landing compares]`;
  }
  return "";
}

/** The short table a landing prints: one line per file or test that was judged, then the verdict and the receipt. */
export function receiptLines(result, { max = 12 } = {}) {
  const r = result && result.receipt;
  const lines = [];
  if (!r) return [`landing-receipt: not judged - ${(result && result.error) || "no receipt"}`];
  const where = r.phase === "pre" ? "pre-flight" : "post-merge proof";
  const head = `landing-receipt: PR ${r.repo ? `${r.repo}#${r.pr}` : `#${r.pr}`} ${r.state || "unknown"}${r.merge_commit ? ` at ${SHORT(r.merge_commit)}` : ""}`;
  // THE PATHS THE LANDING WRITES ITSELF (queue row 1573) are named in the table and in one line each below it, and the
  // "n/n identical" claim is taken over the files that WERE compared: a receipt must never read as if an excluded path
  // matched, nor as if it were red. Old receipts carry no `excluded` array, so their counts print exactly as before.
  const exclusions = Array.isArray(r.excluded)
    ? r.excluded
    : (r.files || []).filter((f) => f && f.excluded).map((f) => ({ path: f.path, why: f.excluded, tip: f.tip, merge: f.merge || f.main }));
  const compared = Math.max(0, Number(r.counts.files || 0) - exclusions.length);
  const exWord = `${exclusions.length} path${exclusions.length === 1 ? "" : "s"} the landing writes itself`;
  const resolvedCount = Number(r.counts.files_resolved || 0);
  const resolvedWord = `${resolvedCount} file${resolvedCount === 1 ? "" : "s"} resolved over a parallel landing`;
  const filesPart =
    r.phase === "pre"
      ? "nothing to compare with main yet (the merge is what carries the files)"
      : compared === 0 && exclusions.length
        ? `no touched file is content to compare - all ${exclusions.length} are the landing's own`
        : `${r.counts.files_ok}/${compared} files identical${resolvedCount ? ` (${resolvedWord})` : ""}${exclusions.length ? `, ${exWord} excluded by name` : ""}`;
  lines.push(`${head}${r.row ? ` (row ${r.row})` : ""} - ${where}: ${filesPart}, ${r.counts.tests_ok}/${r.counts.tests} tests green${Number(r.counts.tests_fallback || 0) > 0 ? ` (${r.counts.tests_fallback} on the FALLBACK runner)` : ""}`);
  // WHERE THE MINUTES WENT (queue row 1768), from this receipt's own clock: the phases in the order they ran, and -
  // when this run really ran the tests - the touched file that took most of the tests phase. A receipt written before
  // `timing` existed simply has no line; nothing is invented for it.
  const tm = r.timing && Array.isArray(r.timing.phases) && r.timing.phases.length ? r.timing : null;
  if (tm) {
    const parts = tm.phases.map((p) => `${p.phase} ${timeWords(p.ms)}`);
    const ran = !r.test_reused && Number(r.test_runs || 0) > 0 ? (r.tests || []).filter((t) => Number(t.ms) > 0) : [];
    const largest = ran.slice().sort((a, b) => Number(b.ms) - Number(a.ms))[0];
    const testNote = largest
      ? ` (of the tests phase, ${largest.path} is ${timeWords(largest.ms)} of ${timeWords(ran.reduce((sum, t) => sum + Number(t.ms), 0))})`
      : "";
    lines.push(
      `landing-receipt: time - ${timeWords(tm.total_ms)} measured in ${tm.phases.length} phase${tm.phases.length === 1 ? "" : "s"}: ${parts.join(", ")}${testNote}`,
    );
  }
  const rows = [];
  for (const f of r.files) {
    // A FILE PROVED BY THE THREE-WAY APPLY SAYS SO IN THE TABLE (bug 21): `ok` alone would hide that whole-file
    // equality could not answer it and a parallel landing shares the file.
    const verdict = f.excluded ? "EXCLUDED (the landing writes it)" : f.resolved ? "ok (resolved over a parallel landing)" : f.ok ? "ok" : "RED";
    const merged = f.merge || f.main || null;
    rows.push(`  file  ${f.path}  tested ${f.tip ? SHORT(f.tip) : "-"}  merge ${merged ? SHORT(merged) : "-"}  ${verdict}`);
  }
  for (const t of r.tests) {
    const counts = t.ran === false ? (t.budget ? "not run (budget)" : `not run - ${t.why || "?"}`) : `${t.pass == null ? "?" : t.pass} pass, ${t.fail == null ? "?" : t.fail} fail`;
    // THE RUNNER, THE MATCHED CONVENTION AND THE RULE THAT CHOSE THE RUNNER, in the row (queue rows 1577, 1585 and
    // 1588): `ok`/`RED` alone answered whether the run passed and never what ran it, why the file was counted as a
    // test, whether the runner was the repository's own or this tool's fallback guess, or - for a file a glob covers -
    // which script's glob listed it and how many files that glob expanded to.
    const how = t.runner ? `via ${t.runner}` : "no runner";
    const why = t.matched ? `, matched by ${t.matched}` : "";
    const rule = t.runner_rule ? `, ${t.runner_fallback ? "FALLBACK runner - " : "runner - "}${t.runner_rule}` : "";
    const verdict = t.ok ? "ok" : t.failure_kind === "runner" ? "RED (runner mismatch)" : "RED";
    rows.push(`  test  ${t.path}  ${counts}${Number(isFinite(Number(t.ms)) && Number(t.ms) > 0) ? `  ${timeWords(t.ms)}` : ""}  ${verdict}  ${how}${why}${rule}${r.test_reused ? " (reused)" : ""}`);
  }
  if (r.reports && r.reports.judged) {
    const claims = r.reports.claims || [];
    for (const c of claims) rows.push(`  page  ${c.path}  claims ${c.claimed}  carried by ${c.real}${c.tag ? ` (${c.tag})` : " (no release yet)"}  ${c.ok ? "ok" : "RED"}`);
    for (const f of r.reports.findings || []) rows.push(`  page  ${f.path}  ${f.kind || "finding"}: ${f.message}  RED`);
    if (r.reports.mode && r.reports.mode !== "release") rows.push(`  page  judged with NO RELEASE LINE (${r.reports.mode}) - ${r.reports.why || "the repository declares none"}`);
  } else if (r.reports) {
    rows.push(`  page  none judged - ${r.phase === "pre" ? "the release is read after the merge" : `no page touched under ${REPORT_DIR}`}`);
  }
  for (const row of rows.slice(0, max)) lines.push(row);
  if (rows.length > max) lines.push(`  ... and ${rows.length - max} more row${rows.length - max === 1 ? "" : "s"} in the receipt`);
  for (const one of exclusions) lines.push(`landing-receipt: excluded - ${one.path}: ${one.why}`);
  // THE FILE A PARALLEL LANDING SHARES, NAMED (bug 21): the file and the landing, and - when the three-way apply
  // proved the PR's own change - that it is present. Never left for the reader to infer from two blob shas.
  for (const f of (r.files || []).filter((one) => one && Array.isArray(one.parallel) && one.parallel.length)) {
    const label = f.parallel.map(landingLabel).join(", ");
    lines.push(
      f.resolved
        ? `landing-receipt: parallel - ${f.path}: ${label} landed the same file; the PR's own change to it is present (${f.resolved.how})`
        : `landing-receipt: parallel - ${f.path}: ${label} landed the same file, and the merge does not carry the PR's own change to it`,
    );
  }
  if (r.run_reason) lines.push(`landing-receipt: tests ${r.test_reused ? `${r.test_reused} reused` : r.test_runs ? `${r.test_runs} file(s) run` : "not run"} - ${r.run_reason}`);
  // THE GLOB THE RECEIPT FOLLOWED, quoted with its script (queue row 1588): a reader has to see the script's own text,
  // the files its glob expanded to, and how many were covered - the runner's name alone cannot show that a file the
  // repository declares was run by the repository's runner rather than this tool's fallback.
  for (const t of (r.tests || []).filter((one) => one && one.runner_glob)) {
    const g = t.runner_glob;
    const listed = (g.matched || []).slice(0, 4).join(", ");
    lines.push(
      `landing-receipt: glob - ${t.path}: ${g.rule || `the glob "${g.token}" expanded to ${g.matched_count} files`}` +
        ` (${listed}${g.matched_more ? ` and ${g.matched_more} more` : ""}); script text ${JSON.stringify(t.runner_script_text || "")}`,
    );
  }
  // A GREEN THAT RODE THE FALLBACK IS SAID OUT LOUD (queue row 1585), not only in the per-file row: a reader scanning
  // the table must not take "tests green" for "the repository's own runner said so".
  const onFallback = (r.tests || []).filter((t) => t && t.runner_fallback);
  if (onFallback.length) {
    const names = onFallback.slice(0, 3).map((t) => t.path).join(", ");
    lines.push(
      `landing-receipt: FALLBACK runner - ${onFallback.length} test file${onFallback.length === 1 ? "" : "s"} ran on node --test because no package.json script names ${onFallback.length === 1 ? "it" : "them"}: ${names}${onFallback.length > 3 ? ` and ${onFallback.length - 3} more` : ""}; a green there is this tool's fallback, not the repository's own runner`,
    );
  }
  // AND A RED THAT IS A RUNNER MISMATCH IS NOT A FAILING TEST (queue row 1588): the table says which it was, so the
  // next reader does not go looking for a broken assertion that was never broken.
  const mismatched = (r.tests || []).filter((t) => t && !t.ok && t.failure_kind === "runner");
  if (mismatched.length) {
    lines.push(
      `landing-receipt: RUNNER MISMATCH - ${mismatched.length} test file${mismatched.length === 1 ? "" : "s"} could not be loaded by this tool's fallback runner, which is not the same thing as a failing test: ${mismatched.slice(0, 3).map((t) => t.path).join(", ")}${mismatched.length > 3 ? ` and ${mismatched.length - 3} more` : ""}; the landing is still RED, and the file is unproved, not broken`,
    );
  }
  for (const red of r.reds) lines.push(`landing-receipt: RED - ${red.message}${ownScratchNote(red.message)}`);
  const pageWord =
    r.reports && r.reports.judged
      ? r.reports.mode === "release"
        ? ", and the touched pages declare the release that carries them"
        : `, and the touched pages were judged with NO RELEASE LINE (${r.reports.mode}) - ${r.reports.why || "the repository declares none"}`
      : "";
  lines.push(
    r.ok
      ? `landing-receipt: GREEN - ${
          r.phase === "pre"
            ? `the content main will contain is proved: ${r.counts.tests}/${r.counts.tests} touched tests pass on the rebase of the branch onto ${SHORT(r.base_commit)}`
            : `the merge is on main, every compared touched blob matches the tested commit${
                exclusions.length ? `, and ${exclusions.length} path${exclusions.length === 1 ? "" : "s"} the landing writes itself ${exclusions.length === 1 ? "was" : "were"} excluded by name (${exclusions.map((one) => one.path).join(", ")})` : ""
              }${resolvedCount ? `, and ${resolvedWord}` : ""}${pageWord}`
        }`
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
  timeoutS = TEST_BOUND_S,
  budgetS = 900,
  fetch = false,
  repoKey = null,
  noReleaseLine = false,
  // THE HOST THE RECORD IS READ FROM, when the caller already has a runner (queue row 1598). land-pr.mjs runs a
  // stand-in gh under --gh-script, and handing that runner in is what lets a fixture's landing take a REAL pre-flight
  // against the fixture's own origin instead of declining to prove anything: only the pull request record comes from
  // the stand-in, and every file and base this proves is read from git.
  gh = null,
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
      repoKey,
      noReleaseLine,
      gh,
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
  "node tools/verify-landing.mjs <pr> [--pre|--post] [--json] [--row <id>] [--repo <path>] [--repo-key <owner/repo>]",
  "       [--base main] [--remote origin] [--pr-source auto|gh|bitbucket] [--pr-json <file>] [--no-release-line]",
  "  Prove a landing the way a second run at main does, at the price of ONE test run:",
  "    --pre (the default until the PR reads MERGED) rebases the branch onto origin/main in a THROWAWAY worktree,",
  "      runs every touched test file there whole (bounded, each named with its runner, the convention that matched",
  "      it and the rule that chose the runner), records the tested sha and tree, and discards the worktree. A",
  "      TypeScript test runs on the runner its own package.json script names (tsx --test, vitest run, ...), and a",
  "      glob in that script's arguments is EXPANDED against the tree before coverage is decided - the receipt quotes",
  "      the script text, the files the glob lists and how many (runner_glob, glob_expansions). A bare test/test:*",
  "      script that names no file is the repository's runner for a file no glob lists (names: \"suite\"). node",
  "      --test is the recorded fallback only when the repository declares none, and a declared runner that is not",
  "      installed is RED with the script named. An unresolved module import under that fallback is RED as a RUNNER",
  "      MISMATCH (failure_kind: \"runner\"), never reported as a failing test. No test file touched -> no worktree and",
  "      no process. A test file is a",
  "      .<test|spec>.<js|mjs|cjs|jsx|ts|tsx|mts|cts> file, a test-*.<ext> script, or any script under test/ or tests/.",
  "    the post-merge proof (the default once the PR reads MERGED) is cheap git reads: the PR reads MERGED with its",
  "      merge commit, every touched file's blob at that MERGE COMMIT is identical to the blob the PRE-FLIGHT",
  "      VERIFIED (carried in the receipt as content, so a rebase that rewrote the tested commit's sha - or a clone",
  "      that never had it - cannot red the landing), and every",
  "      touched page under docs/reports declares the release that carries it",
  "      (tools/report-landing-version.mjs owns that rule; it is called, never re-implemented). A file whose blob",
  "      differs because a PARALLEL LANDING touched the same file is proved by applying the PR's own change onto the",
  "      merge parent: green when the change is present, and the receipt names the file and the landing either way. A",
  "      parallel landing on OTHER files is not a failure. The paths the landing writes itself (CHANGELOG.md and",
  "      package.json's version line) are excluded by name and listed in the receipt's `excluded` array. The",
  "      pre-flight's test counts are reused; the tests run again only when the merge does not carry the tested tree,",
  "      and the receipt says which and why.",
  "  WHERE THE PULL REQUEST IS READ FROM - one of three places:",
  "    gh (the default) reads GitHub through the gh CLI; it must be installed and authenticated.",
  "    Bitbucket (--pr-source bitbucket, or the automatic fallback when gh cannot read the number and a token is",
  "      present) reads Git.sefl REST: /rest/api/1.0/projects/<project>/repos/<slug>/pull-requests/<n> for state,",
  "      source branch and head, and .../pull-requests/<n>/changes for the touched paths. The credential is",
  "      BITBUCKET_SEFL_TOKEN (Bearer, passed to curl on stdin, never in argv); the host is BITBUCKET_SEFL_URL,",
  "      default https://git.sefl.com. Bitbucket's PR record carries NO merge commit, so it is found on the base",
  "      by its merge subject - \"Merge pull request #<n> in <PROJECT>/<repo> from <branch> to <target>\", or a",
  "      squash's \"<title> (pull request #<n>)\" - unless the instance reports properties.mergeCommit.",
  "    --pr-json <file> reads the record from a file, for a host this tool cannot reach. THE RECIPE, exactly these",
  "      fields (gh's `pr view --json` shape; unknown fields are ignored, so gh's whole answer can be saved as-is):",
  "        {",
  "          \"number\": 79,",
  "          \"url\": \"https://git.sefl.com/projects/IA/repos/ai-pipeline-gui/pull-requests/79\",",
  "          \"state\": \"MERGED\",",
  "          \"mergeCommit\": { \"oid\": \"<sha>\" },",
  "          \"baseRefName\": \"main\",",
  "          \"headRefName\": \"<source branch>\",",
  "          \"headRefOid\": \"<sha>\",",
  "          \"files\": [ { \"path\": \"docs/reports/the-page.html\" }, { \"path\": \"lib/thing.js\" } ]",
  "        }",
  "      state is the host's word uppercased; mergeCommit may also be a bare sha string; files may also be strings;",
  "      repo may be given instead of a url (owner/repo, which also keys the receipt). Required: number and state,",
  "      plus mergeCommit for a post-merge proof. gh's own field list, when a file is produced from it, is:",
  `      ${PR_JSON_FIELDS}`,
  "  THE REPOSITORY THAT KEYS THE RECEIPT. --repo-key <owner/repo> names it; otherwise the PR record's url, then the",
  "      checkout's origin. The PR itself is READ FROM IT TOO: gh runs in the checkout being verified and is handed",
  "      --repo when the flag is set, so a run started in another checkout reads the repository the brief named. A",
  "      --repo-key that disagrees with the checkout's origin, or a record that comes back naming another repository,",
  "      is REFUSED by name with both repositories in the sentence rather than written as a receipt about the wrong",
  "      PR (queue row 1735). The receipt is <stateDir>/landing-receipts/pr-<n>-<owner>-<repo>.json, and pr-<n>.json",
  "      only for a run whose repository could not be read; a legacy pr-<n>.json is read when its url names the same",
  "      repository.",
  "  THE PAGES IN A REPOSITORY WITH NO VERSION. The release line is read from package.json, composer.json, pom.xml,",
  "      gradle.properties, pyproject.toml, Cargo.toml, VERSION or version.txt, whichever the tree carries; a",
  "      repository with none may declare {\"releaseLine\": false, \"why\": \"...\"} (or {\"version\": \"x.y.z\"}) in",
  "      .landing-version.json, and --no-release-line declares the same thing for one run, recorded in the receipt.",
  "      In that mode the pages are still judged - an ambiguous or unreadable claim, and a claim no release can",
  "      back, are RED - and reports.mode / reports.why in the receipt say what was judged and why.",
  "  The receipt goes to <stateDir>/landing-receipts/. Exit 0 green, 1 red, 2 nothing could be judged.",
];
export { USAGE };

function parseArgs(argv) {
  const opt = { pr: null, json: false, row: null, repo: null, repoKey: null, base: "main", remote: "origin", fetch: true, timeoutS: TEST_BOUND_S, budgetS: 900, receipts: null, prJson: null, gh: null, prSource: "auto", noReleaseLine: false, phase: "auto", sweep: false, help: false };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = String(argv[i]);
    if (a === "--help" || a === "-h") opt.help = true;
    else if (a === "--json") opt.json = true;
    else if (a === "--no-fetch") opt.fetch = false;
    else if (a === "--no-release-line") opt.noReleaseLine = true;
    else if (a === "--pre") opt.phase = "pre";
    else if (a === "--post") opt.phase = "post";
    else if (a === "--sweep") opt.sweep = true;
    else if (a === "--row") opt.row = argv[++i];
    else if (a === "--repo") opt.repo = argv[++i];
    else if (a === "--repo-key") opt.repoKey = argv[++i];
    else if (a === "--pr-source") opt.prSource = argv[++i];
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
    timeoutS: Number.isFinite(opt.timeoutS) && opt.timeoutS > 0 ? opt.timeoutS : TEST_BOUND_S,
    budgetS: Number.isFinite(opt.budgetS) && opt.budgetS > 0 ? opt.budgetS : 900,
    stateDir: opt.receipts,
    row: opt.row,
    phase: opt.phase,
    prJson: opt.prJson,
    gh: opt.gh ? ghRunner({ gh: opt.gh }) : null,
    repoKey: opt.repoKey,
    prSource: opt.prSource,
    noReleaseLine: opt.noReleaseLine,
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
