// The landing that finishes its own changelog, pinned where it decides, IN A REAL REPOSITORY: the refusals before
// anything is merged, the shape of the PR it reads, and one real repository with a linked tree and an origin - the
// command run from a WORKTREE (the way a landing agent runs it) merges through a stand-in gh, fast-forwards the
// PRIMARY checkout, renders there through land.mjs, and ends on `changelog --check` naming the count.
//
// This is the REPOSITORY half of the gate: the cases that need a real repository, a linked worktree, a stand-in
// gh and a landing. The decisions themselves (parseArgs, readPullRequest, landPrPlan, the tree proof, the fold) are
// pure and live in test/land-pr.test.js, which finishes in about a second; node --test runs each FILE in its own
// process and in parallel, so that file and this one overlap instead of queueing - that is the whole point.
//
// The defect this file is about: `gh pr merge --rebase --admin` bypasses the pre-push render, so a landing that
// stopped at the merge left CHANGELOG.md stale at 1.53.6, at 1.60.0 through 1.60.3, at 1.65.0 and at 1.65.3.
// The fix is one command that does both, and the refusals are the part that has to happen FIRST: a merge that
// cannot be followed by its render is worse than no merge, because nobody then owns the render.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { describe } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { conflictedPaths, mergeAnswerFinal, primaryCheckout, rederivedAlignNeed, settleLine, settleMergeRead, settleSentence } from "../tools/land-pr.mjs";
import { inheritedLanding } from "../tools/verify-version-tags.mjs";
import { readTakeover } from "../tools/land-version.mjs";
import { openProvingBox, retireProvingBox } from "../tools/landing-scratch-owner.mjs";
import { GIT_TEST_ENV, GIT_TEST_ID, ROOT, configureRepo, fixtureExcludes, git } from "../tools/panel-testkit.mjs";

const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);
// THE KIT'S OWN NAME, on every box it cuts (queue row 1698): the sweep judges a box's stamp by the command line of
// the pid that cut it, and this is the string that line carries.
const KIT = "land-pr-repo.test.js";
const VIEW_JSON = "number,url,state,mergeCommit,baseRefName,headRefName,headRefOid,mergeable,mergeStateStatus,title";
// THE TWO HOST READS EVERY UNMERGED RUN MAKES BEFORE IT DECIDES ANYTHING (queue row 1855): the pull request itself
// (`gh pr view`, whose field list does NOT carry rebaseable - asking for it answers Unknown JSON field and the whole
// read fails) and the REST pull request object, which is where the field actually lives. A MERGED pull request is read
// once: GitHub stops computing the field and there is no merge left to gate.
const READS = (pr = 7, slug = "JTest/sandbox") => [
  `pr view ${pr} --json ${VIEW_JSON}`,
  `api repos/${slug}/pulls/${pr}`,
];

// A CAPTURE THE LANDING CARRIES, AS BYTES (row 1770). A real 4x3 PNG, built here so the fixture's bytes are this
// file's own statement: the signature's first byte is 0x89 and the compressed stream carries bytes above 0x7f, which
// is what a UTF-8 round trip destroys - three bytes of U+FFFD where there was one, and a `89 50 4E 47` signature that
// reads `EF BF BD 50 4E 47` afterwards.
function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c ^= byte;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typed = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed), 0);
  return Buffer.concat([length, typed, crc]);
}

function pngCapture(width = 4, height = 3, rgb = [0x89, 0x40, 0xff]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => rgb).flat())]);
  const idat = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

// A BLOB AS BYTES, WITH NO ENCODING ANYWHERE: `git()` in the kit answers a utf8 STRING, and taking a capture's bytes
// through a utf8 string is the very transformation this case exists to catch. So this read hands back the Buffer git
// printed, and the assertion is a hash of those bytes.
function blobBytes(cwd, spec) {
  const r = spawnSync("git", ["-C", cwd, "cat-file", "blob", spec], { maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  assert.equal(r.status, 0, `git cat-file blob ${spec}: ${String(r.stderr || "")}`);
  return r.stdout;
}

// A landing-time report page: the field is the whole claim, and it names the release that carries the page.
function reportPage(claim, body = "the page this landing carries") {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="landing-version" content="${claim}">
<title>t</title>
</head>
<body>
<p>${body}</p>
</body>
</html>
`;
}

// A page with no landing-version field at all: a private record, the shape most of the copies an ignored
// docs/reports/ leaves in a checkout have.
function prosePage(body = "a private copy") {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>private</title>
</head>
<body>
<p>${body}</p>
</body>
</html>
`;
}

// A file hashed, never eyeballed: "byte-identical" is a claim about bytes, so the case compares digests.
function digest(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

// THE SIBLING LANDING THE PRE-FLIGHT'S OWN TEST RUN MAKES (queue row 1598, bug #13). The receipt runs the touched test
// files inside a THROWAWAY rebase of the branch onto origin/main, so a test file is the one place a fixture can move
// the base INSIDE the pre-flight window - the window main moved in on PR #1678 attempt 1. The commit is pushed to the
// fixture's bare origin from the throwaway worktree itself, and it touches no file the branch touches, so the merge
// that follows is clean and the only thing that changed is the base. `everyTime` is the case about a base that will
// not hold still: it pushes on every run, so the lander's bound is what ends the landing.
function advanceTest(everyTime) {
  return `// THE SIBLING LANDING THAT REACHES main WHILE THE RECEIPT'S PRE-FLIGHT IS RUNNING (queue row 1598, bug #13).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const EVERY_TIME = ${everyTime ? "true" : "false"};

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const gitEnv = (args, env, input) =>
  execFileSync("git", args, { encoding: "utf8", input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"], env }).trim();

test("the sibling landing reaches origin/main while the pre-flight is running", () => {
  const origin = git("remote", "get-url", "origin");
  const dir = path.dirname(origin);
  const marker = path.join(dir, "preflight-advanced.once");
  // ONE ADVANCE PER FIXTURE, unless the case is about a base that will not hold still.
  if (!EVERY_TIME && existsSync(marker)) return;
  // EVERY ADVANCE CARRIES A NEW LINE, so no two bases have the same tree: a receipt reuses the counts of content it
  // has already tested, and an advance that re-created the same tree would be a quiet base wearing a new commit.
  const seen = existsSync(marker) ? Number(readFileSync(marker, "utf8").trim() || 0) || 0 : 0;
  const round = seen + 1;
  writeFileSync(marker, String(round) + "\\n", "utf8");
  const base = git("rev-parse", "origin/main");
  const index = path.join(dir, "advance-" + process.pid + "-" + Date.now() + ".index");
  const env = { ...process.env, GIT_INDEX_FILE: index };
  try { rmSync(index, { force: true }); } catch {}
  gitEnv(["read-tree", base + "^{tree}"], env);
  const blob = gitEnv(["hash-object", "-w", "--stdin"], env, "the sibling landing that reached main while the pre-flight was running - advance " + round + "\\n");
  gitEnv(["update-index", "--add", "--cacheinfo", "100644," + blob + ",sibling-lane.txt"], env);
  const tree = gitEnv(["write-tree"], env);
  try { rmSync(index, { force: true }); } catch {}
  const sibling = gitEnv(["commit-tree", tree, "-p", base, "-m", "docs: the sibling landing that reached main during the receipt pre-flight"], env);
  execFileSync("git", ["push", "-q", "origin", sibling + ":refs/heads/main"], { stdio: "ignore" });
  // The base this advance made, for the case that reads it back.
  writeFileSync(path.join(dir, "preflight-base.txt"), sibling + "\\n", "utf8");
});
`;
}

// The bounds this file runs under. One `git` spawn in a throwaway repository is 100-300 ms and one landing against
// the stand-in host is ~30 of them, so the file's wall time is the fixtures plus the landings - and it used to run
// all of it in one blocked event loop, which is why plain `node test/land-pr-repo.test.js` printed nothing for 560 s
// and read as a hang.
//
// WHY THESE ARE THE NUMBERS THEY ARE (row 1136). They were 120 s for one landing and 180 s for one case, and that is
// BELOW what this file's own landings cost when the host is carrying anything else. Measured 2026-12-16 on this
// 16-core host, same tree, both runs green-or-red only by what else was in flight:
//
//   this file alone        12 of 16 pass - four cases killed at 120000 ms (143.2, 143.4, 143.6, 144.8 s), 185.5 s
//   eight files at once    16 of 16 pass - file 148.6 s, slowest case 119.1 s, five cases past 100 s
//
// Every killed landing had already printed the merge, the tree proof, the fast-forward and the tag move, and died
// inside the changelog render: it is progressing, not wedged, and how long it takes is how loaded the host is, not
// how wide the batch is. A bound a progressing landing can cross is a red about the host, so the two bounds now sit
// above the measured loaded case with margin. They stay below the runner's own per-test ceiling - `--test-timeout`
// is 600000 in tools/test-changed.mjs:172 - so a case that is genuinely wedged is still killed and named, by this
// file first and by the run if these are ever raised past it.
//
// None of these bounds is a skip: a child that overruns one KILLS the test by name.
//
// RAISED FOR BUG 20 (queue rows 1626 and 1632), measured rather than guessed. A landing now cuts a tree of its own
// (a shared clone, a checkout, the tag map read from the primary), so it carries about twenty more git spawns than it
// did, and on a host this loaded one spawn is ONE TO TWO SECONDS, not the 100-300 ms the numbers below were sized on.
// Measured 2026-12-30 with ten lanes in flight: one landing paid 175 s where it used to pay about 145, and twenty of
// the file's cases were killed at the old 300 s bound - every one of them a "did not finish in 300000ms", never an
// assertion. 420 s is above the measured loaded cost with room, and 540 s leaves a case with two landings inside the
// runner's own 600 s ceiling (tools/test-changed.mjs).
const BUILD_TIMEOUT_MS = 30_000; // one git command while a fixture is built (a whole 16-spawn fixture is 18-25 s)
const RUN_TIMEOUT_MS = 420_000; // one landing against the stand-in gh, on a loaded host
const TEST_TIMEOUT_MS = 540_000; // one case: up to three child runs plus a fixture copy, under the runner's 600 s
const LANES = Number(process.env.LAND_PR_TEST_LANES || 10); // heavy tests in flight at once - measured best on this host

// The heavy half runs in lanes: each test owns a copy of the fixture and drives real child processes, so the file's
// wall time is about (tests / LANES) x one test instead of the sum of seventeen. The block is left unindented on
// purpose - re-indenting six hundred unchanged lines would bury every line this row actually changes.
describe("the real half: a linked tree, an origin and a stand-in gh", { concurrency: LANES }, () => {
test("primaryCheckout names the primary checkout, not the linked tree asking", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    assert.equal(primaryCheckout(box.linked).replace(/\\/g, "/"), box.work.replace(/\\/g, "/"));
    assert.equal(primaryCheckout(box.work).replace(/\\/g, "/"), box.work.replace(/\\/g, "/"));
  } finally {
    box.done();
  }
});

// ---------- the real half: a linked tree, an origin, and a stand-in gh ----------

function copyTools(dest) {
  mkdirSync(path.join(dest, "tools"), { recursive: true });
  // THE LANDING'S OWN IMPORTS, copied whole: a tool that imports a module the fixture does not carry dies at module
  // resolution before it can refuse anything, and land-pr.mjs now imports the landing receipt's verifier
  // (tools/verify-landing.mjs, row 1576), which imports report-landing-version.mjs and
  // lib/landing-receipt.js. Both are copied beside it for the same reason. `lib/spawn-target.js` is the third (queue
  // row 1720): the tree that holds a branch is looked up there, and it carries no panel imports of its own.
  // `landing-scratch-owner.mjs` is the fourth (queue row 1698): verify-landing.mjs imports it for the box stamp, so a
  // fixture without it dies at import - the exact shape this list exists to prevent.
  const lib = ["landing-receipt.js", "spawn-target.js"];
  const root = [
    "land.mjs",
    "land-pr.mjs",
    "land-pr-command.mjs",
    "changelog.mjs",
    "changelog-scope.mjs",
    "changelog-scope.json",
    "release-history.mjs",
    "release-tag.mjs",
    "verify-version-tags.mjs",
    "version-number.mjs",
    "report-landing-version.mjs",
    "verify-landing.mjs",
    "landing-scratch-owner.mjs",
    // The lander's own-scratch inventory (queue row 1760): verify-landing.mjs and land-pr.mjs both
    // import it, and a fixture without it dies at module resolution before the landing can do anything.
    "landing-own-scratch.mjs",
    "land-version.mjs",
    "version.mjs",
  ];
  for (const f of root) {
    const from = path.join(ROOT, "tools", f);
    const to = path.join(dest, "tools", f);
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, readFileSync(from, "utf8").split(CR + LF).join(LF), "utf8");
  }
  for (const f of lib) {
    const to = path.join(dest, "lib", f);
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, readFileSync(path.join(ROOT, "lib", f), "utf8").split(CR + LF).join(LF), "utf8");
  }
}

// The stand-in host. `gh pr view` reads a file; `gh pr merge` does what GitHub does to the remote. A rebase merge
// re-CREATES the branch's commit (the same tree on a new sha); a squash merge makes ONE commit on the base whose
// tree is the branch's, which is what the tool proves after a fallback. A `refuseRebase` state answers the rebase
// request with the message GitHub sends for a branch carrying merge commits - the refusal PR #956 hit - so the
// fallback can be driven end to end. Every call is appended to a log, so the test can assert the ARGUMENTS the
// command sends (the --rebase --admin and the --squash --admin in particular) and that a refusal sends none.
const FAKE_GH = `
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
const argv = process.argv.slice(2);
// A STAND-IN HOST THAT THROWS MUST SAY WHY: node prints the stack and ends with its own version line, and the lander
// repeats only the last line it was given, so an uncaught error arrives as "Node.js v26.3.0". This names the failure.
process.on("uncaughtException", (e) => {
  console.error("fatal: fake gh " + String((e && (e.stderr || e.message)) || e).trim().split("\\n").filter(Boolean).slice(-1)[0]);
  process.exit(97);
});
const state = JSON.parse(readFileSync(process.env.LAND_PR_FAKE, "utf8"));
appendFileSync(state.log, argv.join(" ") + "\\n");
const gitOut = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const gitEnv = (args, env, input) => execFileSync("git", args, { encoding: "utf8", input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"], env }).trim();
if (argv[0] === "pr" && argv[1] === "view") {
  let view = state.view;
  // A HOST THAT CANNOT ANSWER FOR ITS OWN MERGE (queue row 1839): the read that comes right after "gh pr merge" returns
  // fails, "readBackThrows" times. Only reads taken while the state file already says MERGED are counted - the reads
  // before the merge belong to the plan and are not the phase this fixture is about - and the count is kept in a
  // marker file so a second invocation sees what the first one spent.
  if (state.readBackThrows && state.view.state === "MERGED") {
    const marker = path.join(state.merge.dir, "read-back-throws.json");
    const seen = existsSync(marker) ? JSON.parse(readFileSync(marker, "utf8")) : { reads: 0 };
    if (seen.reads < state.readBackThrows) {
      seen.reads += 1;
      writeFileSync(marker, JSON.stringify(seen), "utf8");
      console.error("fatal: HTTP 502: unexpected EOF while reading the pull request");
      process.exit(1);
    }
  }
  // A SIBLING LANDING THAT REACHES main AFTER THE LANDER'S OWN ALIGNMENT (queue row 1601, bug #15). The lander reads
  // the pull request again right after it pushes the aligned branch, and this is the window PR #1685 attempt 1 lost:
  // the base moved between the alignment's read of it and the receipt's rebase. The commit is written straight into
  // the bare origin and NOT fetched here, so the lander's own alignment keeps reading the base it aligned to and the
  // move only appears at the base read the receipt's pre-flight starts from - which is what makes the pre-flight the
  // thing that sees it. ONE advance per fixture, marker-guarded: a re-run of the lander in the same fixture aligns
  // again onto a base that then holds still, and lands.
  if (state.advanceBaseOnAlign) {
    const head = gitOut("-C", state.merge.bare, "rev-parse", "refs/heads/" + state.merge.branch);
    if (head !== view.headRefOid) {
      const marker = path.join(state.merge.dir, "aligned-advanced.once");
      if (!existsSync(marker)) {
        writeFileSync(marker, head, "utf8");
        const bare = state.merge.bare;
        const baseSha = gitOut("-C", bare, "rev-parse", "refs/heads/main");
        const index = path.join(state.merge.dir, "aligned-advance.index");
        const env = { ...process.env, GIT_INDEX_FILE: index };
        try { rmSync(index, { force: true }); } catch {}
        gitEnv(["-C", bare, "read-tree", baseSha + "^{tree}"], env);
        if (state.advanceBaseOnAlign.version) {
          const before = gitEnv(["-C", bare, "cat-file", "-p", baseSha + ":package.json"], env);
          const after = before.replace(/"version":\\s*"[^"]*"/, '"version": "' + state.advanceBaseOnAlign.version + '"');
          const blob = gitEnv(["-C", bare, "hash-object", "-w", "--stdin"], env, after);
          gitEnv(["-C", bare, "update-index", "--add", "--cacheinfo", "100644," + blob + ",package.json"], env);
        }
        if (state.advanceBaseOnAlign.changelog) {
          const before = gitEnv(["-C", bare, "cat-file", "-p", baseSha + ":CHANGELOG.md"], env);
          const after = before.replace(/^# Changelog\\n\\n?/, "# Changelog\\n\\n" + state.advanceBaseOnAlign.changelog + "\\n\\n");
          const blob = gitEnv(["-C", bare, "hash-object", "-w", "--stdin"], env, after);
          gitEnv(["-C", bare, "update-index", "--add", "--cacheinfo", "100644," + blob + ",CHANGELOG.md"], env);
        }
        const tree = gitEnv(["-C", bare, "write-tree"], env);
        try { rmSync(index, { force: true }); } catch {}
        const sibling = gitOut("-C", bare, "commit-tree", tree, "-p", baseSha, "-m", "docs: the sibling landing's render that reached main after the alignment");
        gitOut("-C", bare, "update-ref", "refs/heads/main", sibling);
        writeFileSync(path.join(state.merge.dir, "aligned-base.txt"), sibling + "\\n", "utf8");
      }
      view = { ...view, headRefOid: head };
    }
  }
  // GITHUB RECOMPUTES MERGEABILITY ASYNCHRONOUSLY (queue row 1737), and until it does it serves the answer it had for
  // the head BEFORE the push. The measured window on PR #1817 was 1.2 s: a head force-pushed from a conflicting commit
  // onto a clean one answered "mergeable CONFLICTING, mergeStateStatus DIRTY, headRefOid <the pre-push head>" 276 ms and
  // 672 ms after the push, and MERGEABLE for the pushed head at 2711 ms. So the stand-in keeps serving the PRE-PUSH
  // view - field AND head sha - for its first "staleOnPush.reads" reads after a head write, and only then answers
  // "staleOnPush.then" for the head on origin. A lander that reads once and refuses therefore fails against a branch
  // that is clean, which is the defect; one that waits out the window lands.
  if (state.staleOnPush) {
    const head = gitOut("-C", state.merge.bare, "rev-parse", "refs/heads/" + state.merge.branch);
    if (head !== view.headRefOid) {
      const marker = path.join(state.merge.dir, "stale-on-push.json");
      const seen = existsSync(marker) ? JSON.parse(readFileSync(marker, "utf8")) : { head: null, reads: 0 };
      const counted = seen.head === head ? seen : { head, reads: 0 };
      counted.reads += 1;
      writeFileSync(marker, JSON.stringify(counted), "utf8");
      if (counted.reads > (state.staleOnPush.reads || 0)) {
        view = { ...view, ...(state.staleOnPush.then || { mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" }), headRefOid: head };
      }
    }
  }
  // GITHUB RECOMPUTES MERGEABILITY AFTER A PUSH (queue row 1596, bug #10): a branch the lander aligned no longer
  // conflicts, and the next read of the pull request says so. Without this the stand-in would report the conflict
  // forever and the alignment could never be seen to land.
  if (state.recomputeOnPush) {
    const head = gitOut("-C", state.merge.bare, "rev-parse", "refs/heads/" + state.merge.branch);
    if (head !== view.headRefOid) view = { ...view, ...state.recomputeOnPush, headRefOid: head };
  }
  // THE HOST HAS NOT COMPUTED MERGEABILITY YET (queue row 1825), which is what GitHub answers for a head pushed a
  // moment ago: the first "unknownReads" reads say UNKNOWN for the head the pull request carries, and only the reads
  // after that say what the case's view says. A lander that refuses at once never reaches the MERGEABLE answer, so
  // this is the fixture that fails on the old code and lands on the new one. The count is kept in a marker file, which
  // is what makes it a count of THIS run's reads rather than of the process's.
  if (state.unknownReads) {
    const marker = path.join(state.merge.dir, "unknown-reads.json");
    const seen = existsSync(marker) ? JSON.parse(readFileSync(marker, "utf8")) : { reads: 0 };
    seen.reads += 1;
    writeFileSync(marker, JSON.stringify(seen), "utf8");
    if (seen.reads <= state.unknownReads) {
      view = { ...view, mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" };
    } else {
      // A HOST ALWAYS REPORTS THE HEAD IT CARRIES, and a view that kept the pre-alignment sha would send the receipt
      // to rebase a commit the branch no longer points at - a fixture defect, not a landing one.
      view = { ...view, headRefOid: gitOut("-C", state.merge.bare, "rev-parse", "refs/heads/" + state.merge.branch) };
    }
  }
  // THE BASE MOVES OVER THE BRANCH'S OWN NUMBER AFTER THE LANDER'S REALIGNMENT (queue row 1825). Row 1816's landing
  // lost exactly this: the lander realigned, main moved again over package.json, and the answer for the head it had
  // just pushed was CONFLICTING - which the old code refused at once. After a head write, main here takes a patch
  // bump (package.json, the file the landing rewrites) and the view answers CONFLICTING for the PUSHED head; after
  // "moves" such heads the answer settles to MERGEABLE, which is the branch being clean on the base that last moved.
  // The moved heads are recorded in a marker file, so a second run in the same fixture does not replay the move.
  if (state.conflictOnPush) {
    const head = gitOut("-C", state.merge.bare, "rev-parse", "refs/heads/" + state.merge.branch);
    if (head !== view.headRefOid) {
      const marker = path.join(state.merge.dir, "conflict-on-push.json");
      const seen = existsSync(marker) ? JSON.parse(readFileSync(marker, "utf8")) : { moved: [] };
      if (!seen.moved.includes(head) && seen.moved.length < (state.conflictOnPush.moves || 1)) {
        const bare = state.merge.bare;
        const baseSha = gitOut("-C", bare, "rev-parse", "refs/heads/main");
        const index = path.join(state.merge.dir, "conflict-move.index");
        const env = { ...process.env, GIT_INDEX_FILE: index };
        // The file the base moves over decides which conflict the lander has to judge: package.json is the file the
        // landing rewrites itself (the moved-base conflict), and any other file the branch also carries is a REAL one.
        const file = state.conflictOnPush.file || "package.json";
        try { rmSync(index, { force: true }); } catch {}
        gitEnv(["-C", bare, "read-tree", baseSha + "^{tree}"], env);
        // A FILE MAIN DOES NOT CARRY YET IS AN ADD/ADD CONFLICT, which is the same real conflict read from the
        // other side: the branch added this path and the base added it too, so an absent file is not an error.
        let before = "";
        try { before = gitEnv(["-C", bare, "cat-file", "-p", baseSha + ":" + file], env); } catch {}
        let after;
        let subject;
        if (file === "package.json") {
          const was = (before.match(/\"version\":\\s*\"([^\"]+)\"/) || [])[1] || "1.0.0";
          const bits = was.split(".").map((n) => Number(n) || 0);
          const next = bits[0] + "." + bits[1] + "." + (bits[2] + 1);
          after = before.replace(/\"version\":\\s*\"[^\"]*\"/, '\"version\": \"' + next + '\"');
          subject = "chore: " + next + " - the version this landing carries";
        } else {
          after = before + (state.conflictOnPush.line || "a line the sibling landing wrote, on the same file\\n");
          subject = "docs: the sibling landing that moved the base over " + file;
        }
        const blob = gitEnv(["-C", bare, "hash-object", "-w", "--stdin"], env, after);
        gitEnv(["-C", bare, "update-index", "--add", "--cacheinfo", "100644," + blob + "," + file], env);
        const tree = gitEnv(["-C", bare, "write-tree"], env);
        try { rmSync(index, { force: true }); } catch {}
        const sibling = gitOut("-C", bare, "commit-tree", tree, "-p", baseSha, "-m", subject);
        gitOut("-C", bare, "update-ref", "refs/heads/main", sibling);
        seen.moved.push(head);
        writeFileSync(marker, JSON.stringify(seen), "utf8");
      }
      if (seen.moved.includes(head)) view = { ...view, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY", headRefOid: head };
      else view = { ...view, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", headRefOid: head };
    }
  }
  // A WORKER PUSHES TO THE HEAD WHILE THE LANDING IS ALIGNING IT (queue row 1720). A real race, and the one the lease
  // exists for: the answer above is the truth at the moment it was read, and the push lands in the window between that
  // read and the aligner's force-with-lease - so the lease is refused as stale, and the refusal has to name the next
  // move. The marker keeps it to one advance, so a re-run in the same fixture is not refused the same way forever.
  if (state.headMovedBeforeAlign) {
    const marker = path.join(state.merge.dir, "head-moved.once");
    if (!existsSync(marker)) {
      writeFileSync(marker, "1", "utf8");
      const bare = state.merge.bare;
      const tip = gitOut("-C", bare, "rev-parse", "refs/heads/" + state.merge.branch);
      const tree = gitOut("-C", bare, "rev-parse", tip + "^{tree}");
      const worker = gitOut("-C", bare, "commit-tree", tree, "-p", tip, "-m", "feat: the worker's own push, which this landing did not make");
      gitOut("-C", bare, "update-ref", "refs/heads/" + state.merge.branch, worker);
      writeFileSync(path.join(state.merge.dir, "head-moved.txt"), worker + "\\n", "utf8");
    }
  }
  console.log(JSON.stringify(view));
  process.exit(0);
}
if (argv[0] === "api" && String(argv[1] || "").startsWith("repos/")) {
  // THE FIELD gh pr view DOES NOT CARRY (queue row 1855): the REST pull request object is where rebaseable lives, and
  // the stand-in answers it with the case's own value - or an explicit null, which is "not said" and not a no.
  const said = state.view && typeof state.view.rebaseable === "boolean" ? state.view.rebaseable : null;
  console.log(JSON.stringify({ number: state.view.number, mergeable: state.view.mergeable, rebaseable: said }));
  process.exit(0);
}
if (argv[0] === "pr" && argv[1] === "merge") {
  const { bare, branch, linked } = state.merge;
  const method = argv.includes("--squash") ? "squash" : "rebase";
  // THE HOST MERGES WHAT ORIGIN CARRIES (queue row 1720). A branch re-aligned BY REF is pushed from a tree of the
  // landing's own, so this checkout of the branch can be BEHIND the remote; GitHub reads the head from the remote, and
  // a stand-in that merged the local ref would be simulating a host nobody can talk to.
  const onOrigin = gitOut("-C", bare, "rev-parse", "refs/heads/" + branch);
  if (onOrigin !== gitOut("-C", linked, "rev-parse", "HEAD")) {
    execFileSync("git", ["-C", linked, "fetch", "-q", "--update-head-ok", bare, "+refs/heads/" + branch + ":refs/heads/" + branch], { stdio: "ignore" });
    execFileSync("git", ["-C", linked, "reset", "-q", "--hard", "refs/heads/" + branch], { stdio: "ignore" });
  }
  if (method === "rebase" && state.refuseRebase) {
    // "refuseRebase: true" is PR #956's refusal; a STRING is the exact answer the case needs (queue row 1855), which
    // is how the generic "Base branch was modified" sentence is driven end to end.
    console.error(typeof state.refuseRebase === "string" ? state.refuseRebase : "GraphQL: This branch can't be rebased because it has merge commits (mergePullRequest)");
    process.exit(1);
  }
  // A SIBLING LANDING THAT REACHES main BETWEEN THE LANDER'S OWN READ AND THIS MERGE (queue row 1855). Here the base
  // really moves, so a refusal that talks about the base is TRUE and the lander must say so with both shas - the other
  // half of the case whose measured answer ("Base branch was modified" over an unchanged 39be9b6) cost row 1806 an
  // hour. The move is written straight into the bare origin and touches a file the branch does not carry.
  if (method === "rebase" && state.moveBaseBeforeMerge) {
    const baseSha = gitOut("-C", bare, "rev-parse", "refs/heads/main");
    const index = path.join(state.merge.dir, "moved-base.index");
    const env = { ...process.env, GIT_INDEX_FILE: index };
    try { rmSync(index, { force: true }); } catch {}
    gitEnv(["-C", bare, "read-tree", baseSha + "^{tree}"], env);
    const blob = gitEnv(["-C", bare, "hash-object", "-w", "--stdin"], env, state.moveBaseBeforeMerge.line || "the sibling landing that reached main\\n");
    gitEnv(["-C", bare, "update-index", "--add", "--cacheinfo", "100644," + blob + "," + (state.moveBaseBeforeMerge.file || "sibling-lane.txt")], env);
    const tree = gitEnv(["-C", bare, "write-tree"], env);
    try { rmSync(index, { force: true }); } catch {}
    const sibling = gitOut("-C", bare, "commit-tree", tree, "-p", baseSha, "-m", "docs: the sibling landing between the read and the merge");
    gitOut("-C", bare, "update-ref", "refs/heads/main", sibling);
    writeFileSync(path.join(state.merge.dir, "moved-base.txt"), sibling + "\\n", "utf8");
    console.error("GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)");
    process.exit(1);
  }
  let tip;
  if (method === "squash") {
    // THE HOST MERGES INTO THE BASE AS IT STANDS: a squash takes the base's CURRENT tip as its parent, which is what
    // GitHub does when a sibling landing reached main after this lander's own read (queue row 1855). Without the read
    // the stand-in would build its squash on a base its own origin has already moved past.
    try { execFileSync("git", ["-C", linked, "fetch", "-q", bare, "+refs/heads/main:refs/remotes/origin/main"], { stdio: "ignore" }); } catch {}
    const base = gitOut("-C", linked, "rev-parse", "origin/main");
    const tree = state.squashDrops
      ? gitOut("-C", linked, "rev-parse", base + "^{tree}")
      : gitOut("-C", linked, "rev-parse", branch + "^{tree}");
    tip = gitOut("-C", linked, "commit-tree", tree, "-p", base, "-m", "squash: " + branch);
    execFileSync("git", ["-C", linked, "push", "-q", bare, tip + ":refs/heads/main"], { stdio: "ignore" });
  } else {
    const baseTip = gitOut("-C", linked, "rev-parse", "origin/main");
    const fork = gitOut("-C", linked, "merge-base", "HEAD", "origin/main");
    if (state.advanceBase) {
      // THE BASE MOVES BETWEEN THE ALIGNMENT AND THE MERGE (queue row 1596, bug #9). A sibling landing reaches the
      // base and touches files the branch does not, so the merged tree is legitimately not the branch tip's - and the
      // rebase that follows is what GitHub's own rebase merge does, commit by commit, which makes the merge commit's
      // first parent a replayed commit rather than the base.
      const baseSha = baseTip;
      const index = path.join(state.merge.dir, "sibling.index");
      const env = { ...process.env, GIT_INDEX_FILE: index };
      try { rmSync(index, { force: true }); } catch {}
      gitEnv(["-C", linked, "read-tree", baseSha + "^{tree}"], env);
      for (const [file, line] of Object.entries(state.advanceBase)) {
        const before = gitEnv(["-C", linked, "cat-file", "-p", baseSha + ":" + file], env);
        const blob = gitEnv(["-C", linked, "hash-object", "-w", "--stdin"], env, before + line);
        gitEnv(["-C", linked, "update-index", "--add", "--cacheinfo", "100644," + blob + "," + file], env);
      }
      const tree = gitEnv(["-C", linked, "write-tree"], env);
      try { rmSync(index, { force: true }); } catch {}
      const sibling = gitOut("-C", linked, "commit-tree", tree, "-p", baseSha, "-m", "docs: the sibling landing that reached main between the alignment and the merge");
      execFileSync("git", ["-C", linked, "push", "-q", bare, sibling + ":refs/heads/main"], { stdio: "ignore" });
      execFileSync("git", ["-C", linked, "fetch", "-q", bare, "+refs/heads/main:refs/remotes/origin/main"], { stdio: "ignore" });
      const at = gitOut("-C", linked, "merge-base", "HEAD", "refs/remotes/origin/main");
      execFileSync("git", ["-C", linked, "rebase", "-q", "--onto", "refs/remotes/origin/main", at], {
        stdio: "ignore",
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      });
    } else if (fork !== baseTip) {
      // A BASE ALREADY AHEAD OF THE BRANCH'S FORK (queue row 1596, bug #10): after the lander's alignment the branch
      // no longer conflicts, and GitHub's rebase replay is what turns it into a merge on the moved base.
      execFileSync("git", ["-C", linked, "rebase", "-q", "--onto", "origin/main", fork], {
        stdio: "ignore",
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      });
    } else {
      execFileSync("git", ["-C", linked, "commit", "-q", "--amend", "--no-edit"], {
        stdio: "ignore",
        env: { ...process.env, GIT_COMMITTER_DATE: "2027-01-01T00:00:00 +0000" },
      });
    }
    tip = gitOut("-C", linked, "rev-parse", "HEAD");
    if (state.dropPath) {
      // THE MERGE DROPPED A FILE THE BRANCH CARRIES: the third proof of row 1596. The tree is re-written without it,
      // and the landing must refuse by that path instead of reporting a finished landing.
      const index = path.join(state.merge.dir, "drop.index");
      const env = { ...process.env, GIT_INDEX_FILE: index };
      try { rmSync(index, { force: true }); } catch {}
      gitEnv(["-C", linked, "read-tree", tip + "^{tree}"], env);
      gitEnv(["-C", linked, "update-index", "--force-remove", "--", state.dropPath], env);
      const tree = gitEnv(["-C", linked, "write-tree"], env);
      try { rmSync(index, { force: true }); } catch {}
      tip = gitOut("-C", linked, "commit-tree", tree, "-p", gitOut("-C", linked, "rev-parse", tip + "^"), "-m", "feat: the merge, with one file missing");
    }
    if (state.dropChangelog) {
      // The merge kept an OLDER copy of CHANGELOG.md than the branch tip carries: the row-1197 shape, where the
      // file the merge kept is a render made before the release it is landing. (Under the version-ownership rule the
      // branch's own copy is already the target's, so an older copy is the one way a real landing can still see this
      // delta - a sibling landing's render that the merge did not take.)
      const base = gitOut("-C", linked, "rev-parse", "origin/main");
      const branchTree = gitOut("-C", linked, "rev-parse", "HEAD^{tree}");
      const older = gitEnv(["-C", linked, "hash-object", "-w", "--stdin"], { ...process.env, GIT_INDEX_FILE: path.join(state.merge.dir, "hash.index") }, "# Changelog\\n\\nan older copy of this file, from before the release it is landing\\n");
      const index = path.join(state.merge.dir, "drop-changelog.index");
      const env = { ...process.env, GIT_INDEX_FILE: index };
      try { rmSync(index, { force: true }); } catch {}
      gitEnv(["-C", linked, "read-tree", branchTree], env);
      gitEnv(["-C", linked, "update-index", "--cacheinfo", "100644," + older + ",CHANGELOG.md"], env);
      const dropped = gitEnv(["-C", linked, "write-tree"], env);
      try { rmSync(index, { force: true }); } catch {}
      tip = gitOut("-C", linked, "commit-tree", dropped, "-p", base, "-m", "feat: the capability this landing carries, and its version");
      execFileSync("git", ["-C", linked, "push", "-q", bare, tip + ":refs/heads/main"], { stdio: "ignore" });
    } else if (state.dropPath) {
      // The commit the merge reports is not the branch's: it is that tree minus one path, so it takes a force.
      execFileSync("git", ["-C", linked, "push", "-q", "--force", bare, tip + ":refs/heads/main"], { stdio: "ignore" });
    } else {
      execFileSync("git", ["-C", linked, "push", "-q", bare, branch + ":refs/heads/main"], { stdio: "ignore" });
    }
  }
  const next = { ...state, view: { ...state.view, state: "MERGED", mergeCommit: { oid: tip } } };
  writeFileSync(process.env.LAND_PR_FAKE, JSON.stringify(next, null, 2));
  console.log("merged " + tip);
  process.exit(0);
}
console.error("fake gh: unsupported " + argv.join(" "));
process.exit(2);
`;

// ---------- the fixture: built once, copied per test ----------
//
// One repository with a linked tree, an origin and a stand-in gh costs sixteen `git` spawns, and on this host one
// spawn costs 100-300 ms, so building it inside every test was 17 x ~9 s of the file's wall time. It is built
// ONCE - the template - and each test takes a copy: a directory copy of a small repository is ~150 ms, and the
// three files that carry an absolute path are rewritten to the copy (the work's origin, the worktree's gitdir, and
// the linked tree's .git file). Nothing else is path-dependent: the objects, refs and worktree are the same bytes,
// so a copy's tips are the template's tips and the stand-in host's headRefOid still names the branch.
//
// The two variants that change the branch's HISTORY rather than the state file - the salvage commit in the middle of
// the branch, and a concurrent landing that took the number - are still built from scratch by buildSandbox(): both
// are one test's fixture, and deriving them from the template would be a second fixture wearing a path rewrite.
//
// EVERY CHILD IS BOUNDED. This is a gate, and a gate that hangs reports nothing: the landings are spawned
// asynchronously with their own timeout, so the event loop turns (the reporter can print), node's per-test timeout
// can fire, and a wedged child fails the test by name instead of holding the file open forever.

const FIXTURE_PATHS = ["work/.git/config", "work/.git/worktrees/linked/gitdir", "linked/.git"];
const slashPath = (p) => String(p || "").split(String.fromCharCode(92)).join("/");

// One bounded async git for the fixture build. Awaiting it (rather than execFileSync) is what lets the other lanes'
// landings run while this one waits, and the timeout is what stops a locked repository from hanging the file.
function gitAsync(cwd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["-C", cwd, ...GIT_TEST_ID, ...args], {
      env: GIT_TEST_ENV,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, BUILD_TIMEOUT_MS);
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`git ${args.join(" ")} in ${cwd} did not finish in ${BUILD_TIMEOUT_MS}ms and was killed`));
        return;
      }
      if (status !== 0) {
        reject(new Error(`git ${args.join(" ")} in ${cwd} failed (${status}): ${err.trim()}`));
        return;
      }
      resolve(out.split(CR).join("").trim());
    });
  });
}

// One landing, run the way a landing agent runs it: a child process in the linked tree, its stdout and stderr
// drained by listeners (a pipe nobody reads is the classic silent deadlock), and a timeout that kills it and
// fails the test with the command and whatever it had said.
function runLanding(linked, stateFile, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(linked, "tools", "land-pr.mjs"), ...args], {
      cwd: linked,
      // WAG_STATE_DIR is the fixture's own: the landing keeps a record of what it will write, and a fixture must
      // never write into the machine's real panel state (row 1577).
      env: { ...process.env, LAND_PR_FAKE: stateFile, GIT_TERMINAL_PROMPT: "0", WAG_STATE_DIR: path.join(path.dirname(stateFile), "state") },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, RUN_TIMEOUT_MS);
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`land-pr ${args.join(" ")} did not finish in ${RUN_TIMEOUT_MS}ms and was killed - it had printed: ${`${out}${err}`.trim().slice(0, 400)}`));
        return;
      }
      resolve({ status, stdout: out, stderr: err });
    });
  });
}

// One bounded tool run in a fixture checkout - the changelog check, in the check's own words.
function runTool(cwd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill(), BUILD_TIMEOUT_MS * 4);
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout: out, stderr: err });
    });
  });
}

// The npm route as a worker runs it: `npm run land:pr -- <args>` in the linked tree. The npm CLI that started this
// suite is used through the same node, so no shell and no PATH guess is involved; a suite run by hand
// (`node test/land-pr-repo.test.js`) falls back to the `npm` on PATH, which on Windows has to go through the shell.
function runNpmRoute(box, args) {
  return new Promise((resolve, reject) => {
    const cli = String(process.env.npm_execpath || "").trim();
    const shell = !cli && process.platform === "win32";
    const quote = (s) => (shell && /[ "]/.test(String(s)) ? `"${String(s)}"` : String(s));
    const argv = ["run", "land:pr", "--", ...args];
    // A shell needs ONE command string (node warns about args with shell: true, and rightly: they are only
    // concatenated), so the fallback path builds the line itself and quotes what has to be quoted.
    const command = shell ? ["npm", ...argv.map(quote)].join(" ") : cli ? process.execPath : "npm";
    const spawned = shell ? [] : cli ? [cli, ...argv] : argv;
    const child = spawn(command, spawned, {
      cwd: box.linked,
      shell,
      windowsHide: true,
      // The stand-in host reads its state from LAND_PR_FAKE, and the route hands its own environment to the tool -
      // so this is the one variable the whole route (npm, the tool, the read-back) has to carry.
      env: { ...process.env, LAND_PR_FAKE: box.stateFile, GIT_TERMINAL_PROMPT: "0", WAG_STATE_DIR: path.join(box.dir, "state") },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill(), RUN_TIMEOUT_MS);
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout: out, stderr: err });
    });
  });
}

// A tool whose run is LOST exactly as row 1080 reported it: the module exits 0 without a plan, without a word and
// without touching the pull request. It re-exports the real tool under an entry guard, so the route can still
// import the argument grammar and the reader it shares with it - the lost run is the CHILD, not a broken import.
function lostRunTool() {
  return `export * from ${JSON.stringify(pathToFileURL(path.join(ROOT, "tools", "land-pr.mjs")).href)};
import { fileURLToPath } from "node:url";
import pathOf from "node:path";
if (process.argv[1] && pathOf.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(0);
`;
}

function boxAt(dir) {
  const work = path.join(dir, "work");
  const linked = path.join(dir, "linked");
  // THE LANDING'S OWN TREE (queue row 1720): a worktree on a branch of its own, cut from the pull request's branch,
  // which is the shape a landing run is started in - `wtgui/<phrase>` - and never the head branch itself.
  const cut = path.join(dir, "cut");
  const stateFile = path.join(dir, "gh.json");
  const log = path.join(dir, "gh.log");
  return {
    dir,
    work,
    linked,
    cut,
    stateFile,
    log,
    calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean),
    run: (...args) => runLanding(linked, stateFile, args),
    // The same landing, run from the tree that does NOT hold the head branch: the measured shape of row 1720.
    runCut: (...args) => runLanding(cut, stateFile, args),
    // A killed child can still hold a handle in the tree for a moment; a temp directory that will not delete is
    // not a test failure, but a test that fails on it would hide the one that matters. THE RETIRE CLEARS THE STAMP
    // TOO (queue row 1698): a box removed without its sidecar leaves a record beside nothing, which is the one
    // leftover the sweep then has to explain.
    done: () => retireProvingBox(dir, { force: true }),
  };
}

// The one repository every base test is a copy of. `extra` here is only the build-time kind: salvage (a machine
// commit in the middle of the branch) and otherLanding (a concurrent landing that took the number).
async function buildSandbox(view = { state: "OPEN", mergeCommit: null }, extra = {}) {
  const dir = openProvingBox("wtgui-land-pr-", { kit: KIT, extra: { note: "the template every base test copies" } });
  const bare = path.join(dir, "origin.git");
  const work = path.join(dir, "work");
  const linked = path.join(dir, "linked");
  mkdirSync(work, { recursive: true });
  await gitAsync(dir, ["init", "-q", "--bare", "-b", "main", bare]);
  await gitAsync(dir, ["init", "-q", "-b", "main", work]);
  configureRepo(work);
  // A FIXTURE'S IGNORE RULES ARE THE FIXTURE'S OWN. The host this suite runs on carries `reports/` in its global
  // ignore file for EVERY repository, so a case about an ignored docs/reports must state its own rule (below) or it
  // would pass on one machine and mean nothing on the next. The empty file is the kit's.
  await gitAsync(work, ["config", "core.excludesFile", fixtureExcludes()]);
  await gitAsync(work, ["config", "core.autocrlf", "false"]);
  await gitAsync(work, ["remote", "add", "origin", bare.replace(/\\/g, "/")]);
  // A GitHub remote for the render's links: the base's file carries them and changelog.mjs refuses without one.
  await gitAsync(work, ["remote", "add", "github", "git@github.com:JTest/sandbox.git"]);
  copyTools(work);
  writeFileSync(path.join(work, "package.json"), `{\n  "name": "sandbox",\n  "version": "1.0.0",\n  "private": true,\n  "scripts": {\n    "land:pr": "node tools/land-pr-command.mjs"\n  }\n}\n`, "utf8");
  writeFileSync(path.join(work, "CHANGELOG.md"), "# Changelog\n", "utf8");
  await gitAsync(work, ["add", "-A"]);
  await gitAsync(work, ["commit", "-q", "-m", "feat: the first capability, so a release has something to name"]);
  await gitAsync(work, ["push", "-q", "-u", "origin", "main"]);
  if (extra.staleOnBase) {
    // THE 1744 SHAPE ON main, BEFORE THE BRANCH IS CUT (row 1694): a page added under the number its own landing
    // declared, whose tag never made it; then the next landing reaches main and tags the release that carries the
    // page. The page now names a release that does not carry it, and no branch touches it.
    writeFileSync(path.join(work, "lane-one.txt"), "the landing that declared 1.0.0 and lost its tag\n", "utf8");
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "chore: 1.0.0 - the version this landing carries"]);
    mkdirSync(path.join(work, "docs", "reports", "empty-band"), { recursive: true });
    writeFileSync(path.join(work, "docs", "reports", "empty-band", "index.html"), reportPage("1.0.0"), "utf8");
    await gitAsync(work, ["add", "-f", "--", "docs/reports/empty-band/index.html"]);
    await gitAsync(work, ["commit", "-q", "-m", "fix: the page the 1.0.0 landing carried"]);
    writeFileSync(path.join(work, "lane-two.txt"), "the landing that carried the page\n", "utf8");
    writeFileSync(
      path.join(work, "package.json"),
      readFileSync(path.join(work, "package.json"), "utf8").replace(/"version":\s*"[^"]*"/, '"version": "1.1.0"'),
      "utf8",
    );
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "chore: 1.1.0 - the version this landing carries"]);
    await gitAsync(work, ["tag", "-a", "v1.1.0", "-m", "v1.1.0"]);
    await gitAsync(work, ["push", "-q", "origin", "main", "refs/tags/v1.1.0"]);
  }
  await gitAsync(work, ["checkout", "-q", "-b", "feature"]);
  if (extra.salvage) {
    // The panel's salvage of a reaped run, committed on the branch before the worker's own commit: the machine
    // subject a rebase merge would replay onto the base as its own commit.
    writeFileSync(path.join(work, "salvaged-run.txt"), "the reaped run's uncommitted files\n", "utf8");
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "wip: row 1112 salvaged from run run_32f9464ac3fb43d99960321de4d3a848"]);
  }
  const pkg = path.join(work, "package.json");
  // `noBump` IS THE BRANCH THAT LEAVES THE NUMBER TO THE LANDER (row 1582): package.json keeps the base's version,
  // which is what PR #1660's branch looked like, and the feat commit below is the only statement of the level.
  if (!extra.noBump) {
    writeFileSync(pkg, readFileSync(pkg, "utf8").replace(/"version":\s*"[^"]*"/, '"version": "1.1.0"'), "utf8");
  }
  // The branch's real content, beside its bump: without it the commit above is a version line alone, and a landing
  // that takes the target's version line would leave the commit with nothing to carry - which is what the salvage
  // case needs to be about the FOLD, not about a commit that emptied itself.
  mkdirSync(path.join(work, "lib"), { recursive: true });
  writeFileSync(path.join(work, "lib", "capability.js"), "export const capability = \"the one this landing carries\";\n", "utf8");
  await gitAsync(work, ["add", "-A"]);
  await gitAsync(work, ["commit", "-q", "-m", "feat: the capability this landing carries, and its version"]);
  if (extra.twoCommits) {
    // TWO COMMITS ABOVE THE BASE, BOTH TOUCHING ONE FILE (queue row 1596, bug #9): a rebase merge re-creates both, so
    // the merged commit's first parent is the FIRST REPLAYED COMMIT, and `merge-tree` of it and the branch tip counts
    // that first commit twice - a conflict where the commit-by-commit replay was clean.
    const cap = path.join(work, "lib", "capability.js");
    writeFileSync(cap, readFileSync(cap, "utf8") + 'export const second = "the second commit above the base";\n', "utf8");
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "feat: the second commit above the base"]);
  }
  if (extra.reportPage) {
    // THE LANDING'S OWN REPORT PAGE. `pageClaim` is the number it names: the number the landing will write, by the
    // row-1582 rule, and not necessarily the one the branch's package.json declares.
    // It is committed in a folder the fixture's own ignore rule hides, so it takes a force-add: this repository's
    // 1,090 pages under docs/reports were tracked the same way.
    appendFileSync(
      path.join(work, ".git", "info", "exclude"),
      "\n# the fixture's copy of this host's global rule - a private page in a checkout is never tracked\ndocs/reports/\n",
      "utf8",
    );
    mkdirSync(path.join(work, "docs", "reports"), { recursive: true });
    writeFileSync(path.join(work, "docs", "reports", "the-sweep-report.html"), reportPage(extra.pageClaim || "1.1.0"), "utf8");
    await gitAsync(work, ["add", "-f", "docs/reports/the-sweep-report.html"]);
    await gitAsync(work, ["commit", "-q", "-m", "docs(reports): the page this landing carries"]);
  }
  if (extra.capture) {
    // THE CAPTURE A REPORT LINKS (row 1770): a real small PNG under docs/reports/assets/, committed on the branch, so
    // the landing CARRIES it - the merge adds it, and the landing's own report pass is the only thing that writes under
    // docs/reports after that merge. This is the fixture that reproduces the three rewritten captures; the file is
    // force-added for the same reason the page is, since this folder is hidden by the fixture's own ignore rule.
    const at = path.join(work, "docs", "reports", "assets", "bugs-page-grouped", "grouped-before.png");
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, pngCapture());
    await gitAsync(work, ["add", "-f", "--", "docs/reports/assets/bugs-page-grouped/grouped-before.png"]);
    await gitAsync(work, ["commit", "-q", "-m", "docs(reports): the capture the report links"]);
  }
  if (extra.branchRender) {
    // The branch's own render, made before it landed: a CHANGELOG.md whose content the merge can drop in favour
    // of the base's, which is the one delta a landing can repair in the same run.
    appendFileSync(
      path.join(work, "CHANGELOG.md"),
      "\n## v1.0.0 - 2026-12-17, 1 commit\n\n- feat: the first capability, so a release has something to name\n",
      "utf8",
    );
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "docs: the render the branch made before it landed"]);
  }
  if (extra.branchSide) {
    // THE BRANCH'S OWN EDIT BESIDE ITS RENDER: a file the base ALSO carries, changed on both sides, so this clone's
    // merge conflicts over it too. That is the shape where the alignment cannot settle the conflict, and the refusal
    // must name every path it was read over.
    for (const [file, line] of Object.entries(extra.branchSide)) {
      appendFileSync(path.join(work, file), line, "utf8");
    }
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "docs: the branch's own edit to a file the base carries"]);
  }
  if (extra.preflightAdvance) {
    // A SIBLING LANDING THAT REACHES main WHILE THE RECEIPT'S PRE-FLIGHT IS RUNNING (queue row 1598, bug #13). The
    // pre-flight runs the touched test files in the throwaway rebase, so a test file is the one place a fixture can
    // move the base INSIDE the window - exactly where main moved on PR #1678 attempt 1. The commit it pushes touches
    // no file the branch touches, so the merge that follows is clean and the only thing that changed is the base.
    mkdirSync(path.join(work, "test"), { recursive: true });
    writeFileSync(path.join(work, "test", "base-advance.test.mjs"), advanceTest(Boolean(extra.preflightAdvanceEveryTime)), "utf8");
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "test: the sibling landing that reaches main while the pre-flight runs"]);
  }
  if (extra.mergeCommitHead) {
    // THE HEAD THAT CARRIES A MERGE COMMIT OF ITS BASE (queue row 1855): PR #1876's shape, which GitHub reported as
    // mergeable true and rebaseable false, and which no `--rebase` merge can land. main takes a commit the branch does
    // not carry and the branch MERGES it, so the merge commit is real and the base is equally real.
    await gitAsync(work, ["checkout", "-q", "main"]);
    writeFileSync(path.join(work, "sibling-lane.txt"), "the sibling landing main carries\n", "utf8");
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "docs: the sibling landing main carries"]);
    await gitAsync(work, ["push", "-q", "origin", "main"]);
    await gitAsync(work, ["checkout", "-q", "feature"]);
    await gitAsync(work, ["merge", "-q", "--no-ff", "-m", "Merge branch 'main' into feature", "main"]);
  }
  // The claim `version.mjs apply` makes: an annotated v<version> on the branch's bump commit, pushed so every lane
  // reads the number as taken. A rebase merge re-creates that commit, and this is the tag it orphans. A branch that
  // did not bump carries no claim, so none is pushed for it.
  await gitAsync(work, ["push", "-q", "origin", "feature"]);
  if (!extra.noBump) {
    await gitAsync(work, ["tag", "-a", "v1.1.0", "-m", "v1.1.0"]);
    await gitAsync(work, ["push", "-q", "origin", "refs/tags/v1.1.0"]);
  }
  if (extra.strandedTag) {
    // A release tag nothing can reach: a commit built on the base's tip that no branch was ever pointed at, tagged
    // as the version the branch carries and pushed. It is the shape a rewritten branch or a force-moved claim leaves
    // behind, and the landing must refuse it BEFORE the merge rather than discover it in the check afterwards.
    const baseCommit = await gitAsync(work, ["rev-parse", "main"]);
    const baseTree = await gitAsync(work, ["rev-parse", "main^{tree}"]);
    const orphan = await gitAsync(work, ["commit-tree", baseTree, "-p", baseCommit, "-m", "the claim this landing cannot settle"]);
    await gitAsync(work, ["tag", "-f", "-a", "v1.1.0", "-m", "v1.1.0", orphan]);
    await gitAsync(work, ["push", "-q", "--force", "origin", "refs/tags/v1.1.0"]);
  }
  // The primary goes back to the base before the linked tree takes the branch: the landing runs FROM a worktree
  // and renders IN the primary checkout, which is the whole shape of the command.
  await gitAsync(work, ["checkout", "-q", "main"]);
  if (extra.baseRendered) {
    // A SIBLING LANDING'S RENDER, ALREADY ON main WHEN THE BRANCH IS ALIGNED (queue row 1601, bug #15). The branch is
    // cut from the commit BEFORE it, so the first alignment takes this text into the branch - which is what leaves a
    // branch whose copies of the landing-owned files are the base's own, the shape a re-run meets. A render that
    // landed before the fork instead would already be in the branch and prove nothing.
    writeFileSync(path.join(work, "CHANGELOG.md"), ["# Changelog", "", extra.baseRendered, "", ""].join(LF), "utf8");
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "docs: the render the sibling landing pushed before this branch was aligned"]);
    await gitAsync(work, ["push", "-q", "origin", "main"]);
  }
  if (extra.baseSide) {
    // THE SIBLING LANDING'S OWN EDIT TO A FILE THE BRANCH ALSO EDITED: with the branch's render beside it, the merge
    // conflicts over a landing-owned file AND one the alignment does not rewrite, which is the refusal this fixture is
    // for. `baseRendered` already moved main, so this is a second commit on the same base.
    for (const [file, line] of Object.entries(extra.baseSide)) {
      appendFileSync(path.join(work, file), line, "utf8");
    }
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "docs: the sibling landing's own edit to a file the branch also carries"]);
    await gitAsync(work, ["push", "-q", "origin", "main"]);
  }
  if (extra.baseBumped) {
    // THE BASE MOVES OVER THE BRANCH'S OWN BUMP (queue row 1596, bug #10): a sibling landing reaches main and takes
    // the same line the branch changed, so GitHub reads the pull request as CONFLICTING over exactly the root version
    // file - one of the two the lander's alignment rewrites. Before the fix, that refusal came first and the branch
    // could never reach the rewrite; the only way through was a hand rebase and a force-push.
    writeFileSync(
      path.join(work, "package.json"),
      readFileSync(path.join(work, "package.json"), "utf8").replace(/"version":\s*"[^"]*"/, `"version": "${extra.baseBumped}"`),
      "utf8",
    );
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", `chore: ${extra.baseBumped} - the version this landing carries`]);
    await gitAsync(work, ["push", "-q", "origin", "main"]);
  }
  if (extra.otherLanding) {
    // A concurrent landing that took the same number: main declares 1.1.0 from a commit the branch does not carry,
    // and its claim is the one the remote's v1.1.0 names. This is the row-870 race, built from the remote's side.
    const otherPkg = path.join(work, "package.json");
    writeFileSync(otherPkg, readFileSync(otherPkg, "utf8").replace(/"version":\s*"[^"]*"/, '"version": "1.1.0"'), "utf8");
    writeFileSync(path.join(work, "other-lane.txt"), "the other lane's change\n", "utf8");
    await gitAsync(work, ["add", "-A"]);
    await gitAsync(work, ["commit", "-q", "-m", "chore: 1.1.0 - the version this landing carries"]);
    await gitAsync(work, ["push", "-q", "origin", "main"]);
    await gitAsync(work, ["tag", "-f", "-a", "v1.1.0", "-m", "v1.1.0"]);
    await gitAsync(work, ["push", "-q", "--force", "origin", "refs/tags/v1.1.0"]);
  }
  await gitAsync(work, ["worktree", "add", "-q", linked, "feature"]);
  if (extra.cutTree) {
    // THE LANDING'S OWN TREE, CUT FROM THE BRANCH (queue row 1720): the panel cuts a landing run into `wtgui/<phrase>`
    // when the pull request's own tree is busy, and this is that shape - a branch of its own cut from `feature`, so the
    // run can read the pull request's head and cannot check it out. Before the fix, every base move inside its receipt
    // proof refused here.
    await gitAsync(work, ["worktree", "add", "-q", "-b", "wtgui/landerAlign-7a1c3f", path.join(dir, "cut"), "feature"]);
  }
  if (extra.privateReport) {
    // THE OPERATOR'S PRIVATE COPIES, in both checkouts the landing touches: the post-merge write runs in the primary
    // and the pre-merge branch rewrite runs in the linked tree, and the defect rewrote the copies in both. Each
    // claims the number the tree carries, because that is what a copy of this branch's own page looks like - and it
    // is what keeps the pre-merge report gate (which reads the folder, not the index) agreeing with them.
    for (const tree of [work, linked]) {
      mkdirSync(path.join(tree, "docs", "reports"), { recursive: true });
      writeFileSync(path.join(tree, "docs", "reports", "private-copy.html"), prosePage("a private copy on this host"), "utf8");
    }
  }

  const stateFile = path.join(dir, "gh.json");
  const log = path.join(dir, "gh.log");
  writeFileSync(log, "", "utf8");
  writeFileSync(
    stateFile,
    JSON.stringify(
      {
        view: {
          number: 7,
          url: "https://github.com/JTest/sandbox/pull/7",
          baseRefName: "main",
          headRefName: "feature",
          headRefOid: await gitAsync(work, ["rev-parse", "feature"]),
          mergeable: "MERGEABLE",
          mergeStateStatus: "CLEAN",
          // THE PR'S TOUCHED FILES, read from this clone. The receipt takes them from the record it is handed, and a
          // stand-in host that names none would let a landing prove its base and no file at all (queue row 1598,
          // bug #13). Only the cases that need the receipt to run a test file ask for them, so every other fixture's
          // record is exactly what it was.
          ...(extra.preflightAdvance
            ? { files: (await gitAsync(work, ["diff", "--name-only", "main...feature"])).split("\n").filter(Boolean).map((p) => ({ path: p })) }
            : {}),
          ...view,
        },
        merge: { dir, work, bare, linked, branch: "feature" },
        ...extra,
        log,
      },
      null,
      2,
    ),
    "utf8",
  );
  writeFileSync(path.join(dir, "fake-gh.mjs"), FAKE_GH.trimStart(), "utf8");
  return boxAt(dir);
}

// The template is built by the first test that needs one, and its promise is shared so that tests starting in
// parallel lanes all wait on the same build instead of racing to make four repositories.
let templatePromise = null;
function template() {
  if (!templatePromise) {
    templatePromise = buildSandbox().then((box) => {
      // THE TEMPLATE IS THE ONE BOX WITH NO TEST TO RETIRE IT, so its stamp is the only thing that outlives a kill.
      // A completed run removes it here; a killed one leaves a box the sweep can prove dead by this pid (row 1698).
      process.on("exit", () => {
        retireProvingBox(box.dir, { force: true });
      });
      return box.dir;
    });
  }
  return templatePromise;
}

// A test's own repository: a copy of the template with the three absolute paths pointed at the copy, and a
// stand-in host that answers for THIS copy (its own state file and its own call log).
async function sandbox(view = { state: "OPEN", mergeCommit: null }, extra = {}) {
  const tpl = await template();
  const dir = openProvingBox("wtgui-land-pr-", { kit: KIT, extra: { note: "a test's own copy of the template" } });
  cpSync(tpl, dir, { recursive: true });
  for (const rel of FIXTURE_PATHS) {
    const file = path.join(dir, rel);
    const text = readFileSync(file, "utf8");
    const at = slashPath(tpl);
    if (!text.includes(at)) throw new Error(`the fixture copy did not carry ${rel} at the template path, so its remotes cannot be pointed at the copy`);
    // The copied file keeps the template's read-only bit from git; on Windows a rename over it is what works.
    rmSync(file, { force: true });
    writeFileSync(file, text.split(at).join(slashPath(dir)), "utf8");
  }
  const stateFile = path.join(dir, "gh.json");
  const log = path.join(dir, "gh.log");
  writeFileSync(log, "", "utf8");
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  writeFileSync(
    stateFile,
    JSON.stringify(
      {
        ...state,
        ...extra,
        view: { ...state.view, ...view },
        merge: { dir, work: path.join(dir, "work"), bare: path.join(dir, "origin.git"), linked: path.join(dir, "linked"), branch: "feature" },
        log,
      },
      null,
      2,
    ),
    "utf8",
  );
  return boxAt(dir);
}

test("one run from the worktree merges, fast-forwards the primary checkout, renders there and prints the count", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const before = git(box.work, ["rev-parse", "main"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // The merge was asked for with the admin bypass, which is what this repo's ruleset requires and what bypasses
    // the pre-push render - the reason the render has to ride in the same command.
    assert.ok(box.calls().includes("pr merge 7 --rebase --admin"), box.calls().join("\n"));
    // THE ANSWER: the merge first, with its own commit, then each step that finishes the landing by the state it
    // leaves. This is the row-1257 shape at its best: a succeeding render answered as merged with the render's
    // result, not as a word decided by the last command.
    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    assert.match(text, new RegExp(`land-pr: merged - PR #7 is MERGED at ${merged.slice(0, 7)} \\(merge commit ${merged}\\)`));
    assert.match(
      text,
      /land-pr: step the changelog render: done - (it committed [0-9a-f]{7} \(docs: render the changelog - 2 releases\) and pushed it to the base|the merged tip [0-9a-f]{7} already carries a current CHANGELOG\.md, so nothing was owed)/,
    );
    assert.match(text, /land-pr: step the release tag move: done - v1\.1\.0 is an annotated tag at [0-9a-f]{7} on origin, the commit that first declared it/);
    assert.match(text, /land-pr: step the changelog check: done - CHANGELOG\.md is current - 2 releases/);
    assert.match(text, /land-pr: the merged tree [0-9a-f]{7} is byte-identical to the branch tip [0-9a-f]{7}/);
    assert.match(text, /fast-forwarded [0-9a-f]{7} -> [0-9a-f]{7}/);
    assert.match(text, /land-pr: done - PR #7 landed at [0-9a-f]{7}, changelog --check reads current - 2 releases, tag v1\.1\.0 at [0-9a-f]{7}/);

    // The primary checkout moved, and its tip is the landing plus its render - one CHANGELOG.md commit, pushed.
    const head = git(box.work, ["rev-parse", "HEAD"]);
    assert.notEqual(head, before);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), head, "the render is pushed");
    assert.deepEqual(git(box.work, ["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean), ["CHANGELOG.md"]);
    assert.equal(git(box.work, ["status", "--porcelain", "-uno"]), "");

    // The file the check just called current names the release the landing carried.
    const changelog = readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8");
    assert.match(changelog, /## v1\.1\.0 /);
    assert.match(changelog, /2 releases from v1\.0\.0/);

    // A second run is idempotent: the PR reads MERGED, the checkout is at the tip, and nothing is committed twice.
    const again = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const againText = `${again.stdout || ""}${again.stderr || ""}`;
    assert.equal(again.status, 0, againText);
    assert.match(againText, /already MERGED|is MERGED/);
    assert.match(againText, /changelog --check reads current - 2 releases/);
    assert.equal(git(box.work, ["rev-parse", "HEAD"]), head, "the second run commits nothing");
    assert.equal(box.calls().filter((l) => l.startsWith("pr merge")).length, 1, "the second run merges nothing");

    // HEAD, THE INDEX AND THE WORKTREE AGREE ON THE MERGED TIP AFTER BOTH RUNS (row 1635's instance of bug 20: a landing
    // left the primary's index at its base while HEAD and the worktree were at main, so the checkout read as modified on
    // the landing's own files and the NEXT landing was blocked by it). `git status --porcelain` is the whole of that
    // claim: an index at another commit shows up there as staged changes, and -uno does not hide them.
    assert.equal(git(box.work, ["rev-parse", "HEAD"]), git(box.work, ["rev-parse", "origin/main"]), "HEAD is the merged tip");
    assert.equal(git(box.work, ["diff", "--cached", "--name-only"]), "", "the index is the merged tip's, not the base's");
    assert.equal(git(box.work, ["status", "--porcelain"]), "", "and the worktree agrees with both");
  } finally {
    box.done();
  }
});

// THE READ-BACK IS THE GATE (queue row 1839). The lander merges, then reads the pull request back to learn the merge
// commit the version write, the render, the tag and the check all stand on. That read used to be ONE attempt: a host
// that could not answer ended the run there, after the merge announcement had printed, with the version write skipped
// and nothing naming the phase that stopped. This is that run, in a real repository, with the stand-in host failing
// every read after the merge: the merge is on the remote, the receipt does NOT read GREEN, the failed phase and its
// reason are named, the version step is named as the step it left owed, and the stale file is named WITH the number it
// should carry.
test("a read-back that cannot see the merge is a FAILED step, never a green receipt: the phase is named, the version write does not run, and the stale file and the number it owes are printed", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox({}, { readBackThrows: 99 });
  try {
    const bare = path.join(box.dir, "origin.git");
    const baseBefore = git(bare, ["rev-parse", "refs/heads/main"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;

    // THE MERGE REALLY HAPPENED - this is a run whose READ could not see it, not a run whose merge failed. The exit
    // code is 1 because the steps that finish the landing are still owed, which is the whole of the fix, and the
    // verdict's first word is the merge, because this run made one.
    assert.equal(r.status, 1, text);
    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    assert.equal(git(bare, ["rev-parse", "refs/heads/main"]), merged, "the base carries the merge");
    assert.match(text, /land-pr: merged, but 2 steps are still to do - PR #7 is MERGED: /);

    // THE RECEIPT DOES NOT READ GREEN, and there is no success line of any shape: the word people stop at is absent,
    // and the only receipt this run produced is the PRE-FLIGHT one, printed before the merge, labelled as such. The
    // post-merge proof, which is the receipt a row closes on, was never written.
    assert.doesNotMatch(text, /land-pr: done/, text);
    assert.doesNotMatch(text, /post-merge proof/, text);
    assert.match(text, /land-pr: the post-merge receipt is NOT GREEN - the pull request read-back failed/);

    // ...AND IT NAMES THE PHASE, THE REASON, AND THE COUNT AND WAIT IT SPENT BEFORE GIVING UP.
    assert.match(
      text,
      /land-pr: step the pull request read-back: FAILED - gh could not read PR #7 back as MERGED - 3 reads 1\.5 s apart, the last one said fatal: HTTP 502: unexpected EOF while reading the pull request/,
    );
    assert.match(text, /left to do: read the pull request with gh pr view 7 to see what the host makes of the merge, then run npm run land:pr again; nothing below this step ran/);
    // THE STEP THE FAILED READ TOOK WITH IT is in the record by name.
    assert.match(text, /land-pr: step the version and the changelog entry: FAILED - it never ran, because the pull request could not be read back after the merge/);
    // AND THE STALE FILE IS NAMED WITH THE VALUE IT SHOULD CARRY, read from the base the merge just moved.
    const staleLine = text.split("\n").find((line) => line.includes("the version write did not run, so package.json")) || "";
    assert.match(staleLine, /the version write did not run, so package\.json on origin\/main is the file now stale: it carries 1\.0\.0/, staleLine);
    assert.match(staleLine, /and the release this landing owes declares 1\.1\.0/, staleLine);
    assert.match(staleLine, /CHANGELOG\.md carries no v1\.1\.0 entry yet/, staleLine);
    // The verdict, last, names both owed steps and reports the merge without a landing.
    assert.match(text, /land-pr: merged, but 2 steps are still to do - PR #7 is MERGED: the pull request read-back \(gh could not read PR #7 back as MERGED - 3 reads 1\.5 s apart, the last one said fatal: HTTP 502: unexpected EOF while reading the pull request\)/);
    assert.match(text, /; the version and the changelog entry \(it never ran, because the pull request could not be read back after the merge\) - settle package\.json so it declares 1\.1\.0/);
    assert.match(text, /\. The merge cannot be undone, and every step not named here is complete\.\s*$/, "the verdict is the last word");

    // THE VERSION WRITE DID NOT RUN, read from the remote: the merged base still declares the base's number, no entry
    // was placed for the release, and nothing was committed on top of the merge.
    assert.equal(JSON.parse(git(bare, ["show", `${merged}:package.json`])).version, "1.0.0", "the merged base still carries the base's number");
    assert.doesNotMatch(git(bare, ["show", `${merged}:CHANGELOG.md`]), /## v1\.1\.0 /, "no entry was placed for the release");
    assert.equal(JSON.parse(readFileSync(box.stateFile, "utf8")).view.state, "MERGED");
    assert.notEqual(baseBefore, merged, "the base moved by this run's merge, and by nothing else");
  } finally {
    box.done();
  }
});

// THE SAME READ, ONE ATTEMPT LATER (queue row 1839). A transport that drops one response, or a host that publishes the
// merge a second after the call, is what the stated retry is for: the second read answers MERGED with its merge commit,
// the run carries on, and the version write still happens - the landing is whole, and the retry is printed with the
// count and the wait it spent, so nobody has to guess that it happened.
test("a read-back that fails once and answers on the retry still writes the version: the landing completes, and the recovered phase is printed with what it waited", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox({}, { readBackThrows: 1 });
  try {
    const bare = path.join(box.dir, "origin.git");
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // THE RETRY IS VISIBLE, with the attempt, the total, the wait and the reason the first read gave.
    assert.match(
      text,
      /land-pr: the pull request read-back recovered on read 2 of 3 after 1\.5 s - PR #7 reads MERGED at [0-9a-f]{7}; the first read fatal: HTTP 502: unexpected EOF while reading the pull request/,
    );
    // ...and nothing was reported as failed or skipped behind it.
    assert.doesNotMatch(text, /NOT GREEN/, text);
    assert.doesNotMatch(text, /the pull request read-back: FAILED/, text);
    assert.match(text, /land-pr: step the version and the changelog entry: done - /);
    assert.match(text, /land-pr: step the changelog render: done - /);
    assert.match(text, /land-pr: step the release tag move: done - v1\.1\.0 is an annotated tag/);
    assert.match(text, /land-pr: done - PR #7 landed at [0-9a-f]{7}, changelog --check reads current - 2 releases/);

    // THE VERSION WRITE RAN: the base the merge moved declares the release, and carries its entry.
    const head = git(bare, ["rev-parse", "refs/heads/main"]);
    const subjects = git(bare, ["log", "--format=%s", `${JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid}..${head}`]);
    assert.match(subjects, /docs: render the changelog - 2 releases/, subjects);
    assert.equal(JSON.parse(git(bare, ["show", `${head}:package.json`])).version, "1.1.0", "the number the landing owes is on the base");
    assert.match(git(bare, ["show", `${head}:CHANGELOG.md`]), /## v1\.1\.0 /);
    // Exactly ONE read was refused: the retry is real, not a second read that never happened.
    assert.equal(JSON.parse(readFileSync(path.join(box.dir, "read-back-throws.json"), "utf8")).reads, 1);
  } finally {
    box.done();
  }
});

test("a landing does not depend on the primary checkout: a dirty tracked file and a staged CHANGELOG.md block nothing and are left exactly as they were", { timeout: TEST_TIMEOUT_MS }, async () => {
  // BUG 20 (queue rows 1626 and 1632), the two shapes measured in one night: three dirty tracked files another run had
  // left, and a STAGED CHANGELOG.md left by an earlier lander that aborted. Both refused `npm run land:pr` outright, and
  // both times the worker escaped by a hand REST merge - which is what left the merges untagged. Here the primary
  // carries BOTH, and the landing must finish whole without touching either.
  const box = await sandbox();
  try {
    const dirtyFile = path.join(box.work, "tools", "land.mjs");
    writeFileSync(dirtyFile, readFileSync(dirtyFile, "utf8") + "\n// another run's edit, left uncommitted in the primary checkout\n", "utf8");
    appendFileSync(path.join(box.work, "CHANGELOG.md"), "\nthe staged entry an earlier lander left behind and never committed\n");
    git(box.work, ["add", "--", "CHANGELOG.md"]);

    const statusBefore = git(box.work, ["status", "--porcelain"]);
    const indexBefore = digest(path.join(box.work, ".git", "index"));
    const changelogBefore = digest(path.join(box.work, "CHANGELOG.md"));
    const landBefore = digest(dirtyFile);
    const headBefore = git(box.work, ["rev-parse", "HEAD"]);
    // The defect itself, read from git: the primary carries a staged entry and a modified tracked file, which is what
    // the lander used to refuse.
    assert.match(statusBefore, /^M {2}CHANGELOG\.md$/m, statusBefore);
    assert.match(statusBefore, /^ M tools\/land\.mjs$/m, statusBefore);

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // THE LANDING IS WHOLE: merged, rendered, tagged and checked - the four steps the hand merge skipped.
    assert.match(text, /land-pr: the primary checkout .* carries 2 tracked changes this landing did not stage \(CHANGELOG\.md; tools\/land\.mjs\)/);
    assert.match(text, /the landing works in a tree of its own, so they do not block it and it does not touch them/);
    assert.match(text, /land-pr: the post-merge half runs in a tree of the landing's own/);
    assert.match(text, /land-pr: step the version and the changelog entry: done -/);
    assert.match(text, /land-pr: step the changelog render: done - /);
    assert.match(text, /land-pr: step the release tag move: done - v1\.1\.0 is an annotated tag/);
    assert.match(text, /land-pr: step the changelog check: done - CHANGELOG\.md is current - 2 releases/);
    assert.match(text, /land-pr: done - PR #7 landed at [0-9a-f]{7}, changelog --check reads current - 2 releases/);
    assert.doesNotMatch(text, /refused - the primary checkout/, text);

    // THE WORK IS ON THE REMOTE, which is where a landing is proved: origin/main carries the render and the number.
    const remoteMain = git(path.join(box.dir, "origin.git"), ["rev-parse", "refs/heads/main"]);
    assert.equal(git(path.join(box.dir, "origin.git"), ["log", "-1", "--format=%s", remoteMain]), "docs: render the changelog - 2 releases");
    assert.match(git(path.join(box.dir, "origin.git"), ["show", `${remoteMain}:CHANGELOG.md`]), /## v1\.1\.0 /);
    assert.equal(JSON.parse(git(path.join(box.dir, "origin.git"), ["show", `${remoteMain}:package.json`])).version, "1.1.0");

    // AND THE PRIMARY IS EXACTLY AS IT WAS: same status, same index bytes, same two files, same tip. The landing was
    // offered no fast-forward because its tree was in the way, and that is a note - never an owed step.
    assert.equal(git(box.work, ["status", "--porcelain"]), statusBefore, "the primary's status is byte-for-byte what it was");
    assert.equal(digest(path.join(box.work, ".git", "index")), indexBefore, "the index was not re-written");
    assert.equal(digest(path.join(box.work, "CHANGELOG.md")), changelogBefore, "the staged file is untouched");
    assert.equal(digest(dirtyFile), landBefore, "the dirty file is untouched");
    assert.equal(git(box.work, ["rev-parse", "HEAD"]), headBefore, "the primary was left where it was");
    assert.match(text, /was left alone - it carries 2 tracked changes this landing did not stage/);
  } finally {
    box.done();
  }
});

test("a primary whose main carries one unpushed commit ahead of origin does not stop the landing, and needs no stranded branch", { timeout: TEST_TIMEOUT_MS }, async () => {
  // THE THIRD SHAPE OF THE SAME DEFECT (row 1624, measured the same night): another lane's CHANGELOG render, committed
  // on the primary's main and never pushed. The lander refused with "the primary checkout carries 1 commit main does not
  // have", and the worker had to rescue the commits onto stranded/v3.72.0-render-<sha> branches before anything could
  // land. A landing is decided by the branch, the pull request and the remote: local-only commits are the checkout's.
  const box = await sandbox();
  try {
    writeFileSync(path.join(box.work, "CHANGELOG.md"), "# Changelog\n\nthe render another lane committed here and never pushed\n", "utf8");
    git(box.work, ["commit", "-q", "-am", "docs: the render another lane left unpushed on the primary"]);
    const localOnly = git(box.work, ["rev-parse", "HEAD"]);
    const statusBefore = git(box.work, ["status", "--porcelain"]);

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // THE LINE NAMES THE COMMIT AND SAYS IT IS NOT THE LANDING'S PROBLEM.
    assert.match(text, /land-pr: the primary checkout .* carries 1 commit main does not have \([0-9a-f]{7} docs: the render another lane left unpushed on the primary\)/);
    assert.match(text, /the landing publishes its own tree and does not rewrite them/);
    assert.match(text, /land-pr: done - PR #7 landed at [0-9a-f]{7}, changelog --check reads current - 2 releases/);
    assert.doesNotMatch(text, /refused - the primary checkout/, text);

    // THE LANDING IS ON THE REMOTE AND THE LOCAL-ONLY COMMIT IS EXACTLY WHERE IT WAS.
    assert.match(git(path.join(box.dir, "origin.git"), ["show", "refs/heads/main:CHANGELOG.md"]), /## v1\.1\.0 /);
    assert.equal(git(box.work, ["rev-parse", "HEAD"]), localOnly, "the unpushed commit was not rewritten, moved or dropped");
    assert.equal(git(box.work, ["status", "--porcelain"]), statusBefore, "the primary's status is what it was");
    // AND NO RESCUE WAS NEEDED: a stranded branch is what the old refusal forced a worker to make.
    assert.equal(git(box.work, ["branch", "--list", "stranded/*"]), "", "no stranded branch had to be cut");
  } finally {
    box.done();
  }
});

test("a refused landing merges nothing, and says why before it touches the tip", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox({ state: "CLOSED" });
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    assert.match(text, /land-pr: refused - PR #7 is CLOSED, not MERGED/);
    assert.deepEqual(box.calls(), READS());
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), before);
  } finally {
    box.done();
  }
});

test("--check judges only: it reads GitHub's mergeable answer, merges nothing and writes nothing", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const r = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.match(text, /PR #7 reads OPEN, mergeable MERGEABLE, mergeStateStatus CLEAN/);
    assert.match(text, /would proceed - PR #7 would be merged with --rebase --admin \(mergeable MERGEABLE, mergeStateStatus CLEAN\)/);
    assert.equal(box.calls().filter((l) => l.startsWith("pr merge")).length, 0);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), before);
    assert.equal(readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8"), "# Changelog\n");
  } finally {
    box.done();
  }
});

test("the npm route lands the PR, and its own line says so", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const r = await runNpmRoute(box, ["7", "--gh-script", path.join(box.dir, "fake-gh.mjs")]);
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    // The tool's own record reaches the reader through npm, and the route adds the state it read back.
    assert.match(text, /land-pr: merged - PR #7 is MERGED at [0-9a-f]{7}/);
    assert.match(text, /land-pr: done - PR #7 landed at [0-9a-f]{7}/);
    assert.match(text, /land-pr: the npm route landed - PR #7 is MERGED at [0-9a-f]{7}/);
    assert.notEqual(git(box.work, ["rev-parse", "origin/main"]), before, "the route merged and pushed");
  } finally {
    box.done();
  }
});

test("the npm route refuses a lost run: exit 0 from the tool, nothing merged, and a refusal naming PR #7", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    // Row 1080's shape, in the tree the route runs: the tool exits 0 and says nothing, and the PR is still OPEN.
    writeFileSync(path.join(box.linked, "tools", "land-pr.mjs"), lostRunTool(), "utf8");
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const r = await runNpmRoute(box, ["7", "--gh-script", path.join(box.dir, "fake-gh.mjs")]);
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.notEqual(r.status, 0, text);
    assert.match(text, /land-pr: the landing exited 0, but PR #7 reads OPEN, not MERGED/);
    assert.match(text, /nothing was landed, so this route refuses to report success/);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), before, "a lost run moves nothing");
    assert.equal(box.calls().filter((l) => l.startsWith("pr merge")).length, 0, "a lost run merges nothing");
  } finally {
    box.done();
  }
});

test("the npm route refuses a run that exited non-zero and said nothing at all", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    // The other half of the silence: the tool fails without a word. The exit code survives, and the route names
    // the fact that there is no reason in the output to act on.
    writeFileSync(path.join(box.linked, "tools", "land-pr.mjs"), lostRunTool().replace("process.exit(0)", "process.exit(1)"), "utf8");
    const r = await runNpmRoute(box, ["7", "--gh-script", path.join(box.dir, "fake-gh.mjs")]);
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.notEqual(r.status, 0, text);
    assert.match(text, /land-pr: the landing exited 1 and printed nothing - nothing was landed/);
  } finally {
    box.done();
  }
});

test("a number that names another branch's already-merged pull request is refused by name, and nothing is merged (row 1753)", { timeout: TEST_TIMEOUT_MS }, async () => {
  // THE ROW'S OWN SHAPE, in a sandbox: a run passes its ROW id where a PR number goes, and the number resolves to a
  // different pull request that another branch has already merged. The head is a branch this tree was not cut from, so
  // the refusal names both and nothing about that pull request is judged - no base, no mergeability, no merge.
  // The head sha is one this clone does not carry and whose branch it never fetched, which is the honest shape of
  // somebody else's pull request: nothing here can stand in for it.
  const box = await sandbox({
    state: "MERGED",
    mergeCommit: null,
    headRefName: "20261230_1531_ASSISTANT-3_emptyBand",
    headRefOid: "abcdef0123456789abcdef0123456789abcdef01",
  });
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    // The first line names whose pull request the number is, before anything else is read about it.
    assert.match(text, /land-pr: number 7 resolves to PR #7, head 20261230_1531_ASSISTANT-3_emptyBand/, text);
    assert.match(text, /land-pr: refused - PR #7 is head 20261230_1531_ASSISTANT-3_emptyBand, this tree is on feature/, text);
    assert.match(text, /a queue row id is not a pull request number/, text);
    assert.deepEqual(box.calls(), [`pr view 7 --json ${VIEW_JSON}`], "a MERGED pull request is read once: there is no merge left to gate");
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), before);
  } finally {
    box.done();
  }
});

test("--check refuses a CONFLICTING PR by the field it read, before any merge is attempted", { timeout: TEST_TIMEOUT_MS }, async () => {
  for (const [mergeable, mergeStateStatus, want, also] of [
    ["CONFLICTING", "DIRTY", /refused - PR #7 is CONFLICTING against main \(mergeable CONFLICTING\)/],
    ["MERGEABLE", "DIRTY", /refused - PR #7 is DIRTY against main \(mergeStateStatus DIRTY\)/],
    ["UNKNOWN", "UNKNOWN", /refused - GitHub has not finished computing/],
    // THE ROW-1737 TRUTH TABLE ROW: a CONFLICTING answer read by a run that pushed nothing. `--check` makes no head
    // write and this run has none to compare the answer against, so it cannot tell a stale CONFLICTING from a real one,
    // and it makes exactly ONE read - the sentence has to say so, or the refusal reads as a conflict the field settled
    // on. A read that had polled here would be waiting on nothing (see settleMergeRead's no-head-write case), and the
    // case that must poll - the same answer just after this run's own push - is the fixture beside this table.
    ["CONFLICTING", "DIRTY", /refused - PR #7 is CONFLICTING against main \(mergeable CONFLICTING\)/, /that answer was read once, with no waiting: this run pushed no head/],
  ]) {
    const box = await sandbox({ state: "OPEN", mergeCommit: null, mergeable, mergeStateStatus });
    try {
      const r = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
      const text = `${r.stdout || ""}${r.stderr || ""}`;
      assert.equal(r.status, 1, text);
      assert.match(text, new RegExp(`PR #7 reads OPEN, mergeable ${mergeable}, mergeStateStatus ${mergeStateStatus}`));
      assert.match(text, want);
      if (also) assert.match(text, also, text);
      assert.deepEqual(box.calls(), READS(), "a refusal sends no merge, and a run that pushed nothing does not wait");
    } finally {
      box.done();
    }
  }
});

test("a render that fails after the merge is reported as merged with the failing step named, and the merge is not undone", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    // The render step throws where nothing in tools/land.mjs catches it: a stand-in that fails on its first line,
    // committed on main so it is the tree's own state rather than an edit the landing would refuse. This is the
    // shape a transient fault takes inside a step the landing depends on, and the one the command must never answer
    // by calling the landing failed.
    writeFileSync(path.join(box.work, "tools", "land.mjs"), 'throw new Error("the stand-in render cannot read the tag ledger");\n', "utf8");
    git(box.work, ["commit", "-q", "-am", "test: the render step stands in with a throwing script"]);
    git(box.work, ["push", "-q", "origin", "main"]);
    // The branch is behind that commit now, and the stand-in host pushes the branch to main: rebase it onto the
    // stand-in so the merge stays the fast-forward a rebase merge is.
    git(box.linked, ["rebase", "-q", "main"]);
    git(box.linked, ["push", "-q", "--force", "origin", "feature"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);

    // THE MERGE IS STILL THE ANSWER: it reads merged, with its commit, before the step that failed.
    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    assert.match(text, new RegExp(`land-pr: merged - PR #7 is MERGED at ${merged.slice(0, 7)} \\(merge commit ${merged}\\)`));

    // ONE line names the failing step, what it said and what is left - and no line calls the landing failed.
    const named = text.split("\n").filter((l) => l.includes("land-pr: step the changelog render: FAILED"));
    assert.equal(named.length, 1, text);
    assert.match(named[0], /^land-pr: step the changelog render: FAILED - the stand-in render cannot read the tag ledger; left to do: run npm run land:pr again - it renders in a tree of its own at the merged tip, so no checkout has to be clean for it/);
    assert.match(text, /land-pr: merged, but 2 steps are still to do - PR #7 is MERGED at [0-9a-f]{7}: the changelog render/);
    assert.doesNotMatch(text, /^land-pr: failed|landing failed/im, text);
    // No stack, and no echo of the source line that threw: the frames are what made a good landing unreadable.
    assert.doesNotMatch(text, /^\s+at /m, text);
    assert.doesNotMatch(text, /throw new Error\(/, text);

    // Nothing after the merge rendered: the checkout is clean on the tip, and the ONE commit on top of the merge is
    // the landing's own version step (row 1577) - the number is written after the merge, and it is not the render.
    const head = git(box.work, ["rev-parse", "HEAD"]);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), head);
    assert.equal(git(box.work, ["log", "-1", "--format=%s"]), "chore: 1.1.0 - the version this landing carries");
    assert.equal(git(box.work, ["rev-parse", `${head}^`]), merged, "the only commit above the merge is the version step's");
    assert.equal(git(box.work, ["status", "--porcelain", "-uno"]), "");
  } finally {
    box.done();
  }
});

// Row 1250's sighting, driven end to end: a renderer that commits and pushes its file and THEN exits non-zero over
// the anchor. The step completed, and the answer must say so - the whole defect this row exists for is a tool that
// did the work and then answered "failed".
test("a render that commits and pushes before exiting non-zero is reported as a done step, not as a failed landing", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    // The stand-in runs the real render and then fails the way an anchor step does: the tree it writes is the real
    // one, the exit code is not.
    const real = path.join(box.work, "tools", "land-real.mjs");
    writeFileSync(real, readFileSync(path.join(box.work, "tools", "land.mjs"), "utf8"), "utf8");
    writeFileSync(
      path.join(box.work, "tools", "land.mjs"),
      [
        'import { spawnSync } from "node:child_process";',
        `spawnSync(process.execPath, [${JSON.stringify(real)}], { stdio: "inherit" });`,
        'console.log("land: FAILED - the anchor ledger could not be read after the render");',
        "process.exit(1);",
        "",
      ].join("\n"),
      "utf8",
    );
    git(box.work, ["add", "-A"]);
    git(box.work, ["commit", "-q", "-m", "test: the render stands in and fails after it commits"]);
    git(box.work, ["push", "-q", "origin", "main"]);
    git(box.linked, ["rebase", "-q", "main"]);
    git(box.linked, ["push", "-q", "--force", "origin", "feature"]);

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    // The render's commit is on main, on top of the merge, and the step reads DONE with the command's own words
    // quoted beside the state that overrules them.
    const head = git(box.work, ["rev-parse", "HEAD"]);
    assert.notEqual(head, merged);
    assert.deepEqual(git(box.work, ["show", "--name-only", "--format=", head]).split("\n").filter(Boolean), ["CHANGELOG.md"]);
    assert.match(text, new RegExp(`land-pr: step the changelog render: done - it committed ${head.slice(0, 7)} \\(docs: render the changelog - 2 releases\\) and pushed it to the base`));
    assert.match(text, /its command said "FAILED - the anchor ledger could not be read after the render", but the state it produces is in place/);
    assert.match(text, /land-pr: step the changelog check: done - CHANGELOG\.md is current - 2 releases/);
    assert.match(text, /land-pr: done - PR #7 landed at [0-9a-f]{7}, changelog --check reads current - 2 releases/);
    assert.doesNotMatch(text, /still to do/, text);
  } finally {
    box.done();
  }
});

test("--check reads a freshly landed tree as done: the render the landing just pushed is current, not owed", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const landed = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    assert.equal(landed.status, 0, `${landed.stdout}${landed.stderr}`);
    const head = git(box.work, ["rev-parse", "HEAD"]);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), head, "the landing pushed its render");

    const r = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    // The state every landing leaves: merged, fast-forwarded, rendered. It must read finished, with no render
    // demanded and no number told to move - the two lines that made a good landing look unfinished.
    assert.match(text, /the changelog is current - 2 releases/);
    assert.match(text, /done - PR #7 is MERGED at [0-9a-f]{7}, origin\/main carries it and the changelog is current; nothing is left to land/);
    assert.doesNotMatch(text, /the render is owed|must move|not current|would proceed/, text);

    // The judge wrote nothing and merged nothing: the tip, the file and the call log are the landing's.
    assert.equal(git(box.work, ["rev-parse", "HEAD"]), head);
    assert.equal(git(box.work, ["status", "--porcelain", "-uno"]), "");
    assert.equal(box.calls().filter((l) => l.startsWith("pr merge")).length, 1, "the judge merges nothing");
  } finally {
    box.done();
  }
});

test("--check fails a landed PR whose render is really missing, and names the render as owed", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const landed = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    assert.equal(landed.status, 0, `${landed.stdout}${landed.stderr}`);
    // The damage a landing that died before its render leaves: the merge is on main, the render commit is not.
    // Dropping it from the checkout AND from the remote is what makes this a missing render rather than a
    // fast-forward that is merely behind.
    git(box.work, ["reset", "-q", "--hard", "HEAD~1"]);
    git(box.work, ["push", "-q", "--force", "origin", "main"]);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), git(box.work, ["rev-parse", "HEAD"]));

    const r = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    assert.match(text, /the changelog is not current - CHANGELOG\.md is stale/);
    assert.match(text, /not done - PR #7 is MERGED at [0-9a-f]{7}, but the render is owed; run npm run land:pr to finish it/);
    assert.doesNotMatch(text, /nothing is left to land/, text);
  } finally {
    box.done();
  }
});

test("the primary checkout's own untracked artifacts are not part of the landing, and the render's commit is still one file", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    writeFileSync(path.join(box.work, "config.7330.json"), "{}\n", "utf8");
    appendFileSync(path.join(box.work, "local-note.md"), "another run's artifact\n", "utf8");
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    // AN UNTRACKED FILE IS NOT A TRACKED CHANGE, so the primary is still offered the fast-forward - and the landing's
    // own tree never carried the artifacts at all, which is what "not part of the landing" means (bug 20).
    assert.match(text, /fast-forwarded [0-9a-f]{7} -> [0-9a-f]{7}/);
    assert.match(text, /changelog --check reads current - 2 releases/);
    assert.deepEqual(git(box.work, ["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean), ["CHANGELOG.md"]);
    assert.equal(readFileSync(path.join(box.work, "config.7330.json"), "utf8"), "{}\n", "the stray file is not touched");
    assert.equal(readFileSync(path.join(box.work, "local-note.md"), "utf8"), "another run's artifact\n", "and neither is the other");
  } finally {
    box.done();
  }
});

// The commit origin's v<version> tag peels to - the `^{}` line, which is the one a reader (and the gate) follows.
function peeled(box, name = "v1.1.0") {
  const exact = new RegExp(`refs/tags/${name.replace(/\./g, "\\.")}(\\^\\{\\})?$`);
  const lines = git(box.work, ["ls-remote", "--tags", "origin"])
    .split("\n")
    .filter(Boolean)
    .filter((l) => exact.test(l.split(/\s+/)[1] || ""));
  const line = lines.find((l) => l.endsWith("^{}")) || lines[lines.length - 1] || "";
  return line.split(/\s+/)[0] || "";
}

test("the landing moves the release tag onto the commit the rebase merge produced, with no hand step", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const claimed = git(box.linked, ["rev-parse", "HEAD"]);
    assert.equal(peeled(box), claimed, "the fixture starts where a real branch does: the claim is on the pre-merge sha");

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    assert.notEqual(merged, claimed, "a rebase merge re-creates the branch's commit under a new sha");
    // THE ANCHOR NAMES THE COMMIT THAT FIRST DECLARES THE NUMBER. Under the version-ownership rule (row 1577) the
    // merge carries the base's number and the landing's own bump commit declares v1.1.0, so the tag names that
    // commit - one above the merge - and the claim the branch made is moved onto it, with the move named.
    const tagged = git(box.work, ["rev-parse", "v1.1.0^{commit}"]);
    assert.notEqual(tagged, claimed, "the release is not anchored on the branch's pre-merge sha");
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}:package.json`])).version, "1.1.0", "the tag names the commit that declares 1.1.0");
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}^:package.json`])).version, "1.0.0", "its parent carries the target's number");
    git(box.work, ["merge-base", "--is-ancestor", merged, tagged]);
    assert.ok(text.includes(`land-pr: step the release tag move: done - v1.1.0 is an annotated tag at ${tagged.slice(0, 7)} on origin`), text);
    assert.match(text, /land-pr: done .*tag v1\.1\.0 at [0-9a-f]{7}/);
    assert.match(text, /v1\.1\.0 was claimed at [0-9a-f]{7}, which origin\/main does not carry, so the tag is moved to/);
    assert.equal(peeled(box), tagged, "origin's tag names the commit that declares the number, not the branch's pre-merge one");

    // The second run finds the anchor right: nothing is force-pushed, nothing is merged, nothing is committed.
    const tip = git(box.work, ["rev-parse", "HEAD"]);
    const again = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const againText = `${again.stdout || ""}${again.stderr || ""}`;
    assert.equal(again.status, 0, againText);
    assert.match(againText, /land-pr: v1\.1\.0 is already at [0-9a-f]{10} on origin/);
    assert.equal(peeled(box), tagged, "and the anchor is the commit that declares the number");
    assert.equal(git(box.work, ["rev-parse", "HEAD"]), tip);
  } finally {
    box.done();
  }
});

// The defect behind this file's newest half: a turnover branch that merged main into itself carries merge commits,
// and GitHub refuses to REBASE such a branch - PR #956 hit it and the landing could not run at all. The content can
// still land as one squash. These two tests drive that fallback, and the one after proves the tool refuses to call
// the landing finished when the squash did not carry the branch.
test("a rebase GitHub refuses falls back to squash and admin, and proves the squash carried the branch whole", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox({ state: "OPEN", mergeCommit: null }, { refuseRebase: true });
  try {
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // The merge commit the stand-in host recorded, read AFTER the landing because the PR only merges during it. The
    // tool prints the short sha after "at" and the FULL oid inside "(merge commit ...)", so the answer is pinned to
    // the oid the host wrote rather than to a width it never prints: this assertion used to expect 7 hex characters
    // inside the parens and was red on a tool that was right.
    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;

    // The rebase was tried first, was refused, and the squash was asked for with the admin bypass too.
    assert.deepEqual(
      box.calls().filter((l) => l.startsWith("pr merge")),
      ["pr merge 7 --rebase --admin", "pr merge 7 --squash --admin"],
      text,
    );
    assert.match(text, /GitHub refused the rebase merge - GraphQL: This branch can't be rebased because it has merge commits/);
    assert.match(text, /falling back to --squash --admin/);
    assert.match(text, new RegExp(`land-pr: merged - PR #7 is MERGED at ${merged.slice(0, 7)} \\(merge commit ${merged}\\) via squash`));
    assert.match(text, /the merged tree [0-9a-f]{7} is byte-identical to the branch tip [0-9a-f]{7}/);
    assert.match(text, /done - PR #7 landed at [0-9a-f]{7} via squash/);
    assert.match(text, /changelog --check reads current - 2 releases/);

    // main carries ONE squash commit with no second parent, and its tree is the branch's. Compare that commit, not
    // HEAD: the render adds one CHANGELOG.md commit on top of it.
    const head = git(box.work, ["rev-parse", "HEAD"]);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), head);
    // The squash carries the branch tip AS THE LANDING ALIGNED IT (its two files taken from the target), which is
    // the tip that was pushed before the merge.
    assert.equal(git(box.work, ["rev-parse", `${merged}^{tree}`]), git(box.work, ["rev-parse", "origin/feature^{tree}"]));
    assert.equal(git(box.work, ["rev-list", "--parents", "-n1", merged]).split(" ").length, 2, "one parent, so a squash not a merge");

    // The render still rode along, and it is still one file.
    assert.deepEqual(git(box.work, ["show", "--name-only", "--format=", "HEAD"]).split("\n").filter(Boolean), ["CHANGELOG.md"]);
    assert.match(readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8"), /## v1\.1\.0 /);
  } finally {
    box.done();
  }
});

test("a squash that did not carry the branch is refused before the checkout moves or anything is rendered", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox({ state: "OPEN", mergeCommit: null }, { refuseRebase: true, squashDrops: true });
  try {
    const before = git(box.work, ["rev-parse", "HEAD"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    assert.match(text, /the merged tree [0-9a-f]{7} is neither the branch tip [0-9a-f]{7} nor the merge of origin\/main and it \([0-9a-f]{7}\)/);
    assert.match(text, /differs: M\s+package\.json/);
    // THE VERDICT IS THE LINEAGE SENTENCE (queue row 1753): a merge that carries neither the tip nor the tree is not
    // reported as "merged with one step left", and the remedy is in the same line.
    assert.match(text, /land-pr: step the merge's lineage: FAILED - MERGED but does not carry this branch/);
    assert.match(text, /push feature and open a new PR; nothing was fast-forwarded or rendered/);
    assert.doesNotMatch(text, /land-pr: done/);

    // Nothing was fast-forwarded, rendered or tagged: the proof runs before the checkout moves.
    assert.equal(git(box.work, ["rev-parse", "HEAD"]), before);
    assert.equal(readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8"), "# Changelog\n");
    assert.equal(box.calls().filter((l) => l.startsWith("pr merge")).length, 2);
  } finally {
    box.done();
  }
});

// THE FIELD THE LANDER NEVER READ (queue row 1855). PR #1876 read `rebaseable: false` while `mergeable: true` because
// its head carried a merge commit of main, and the ruleset requires linear history. The lander's only merge is
// `--rebase`, so that merge could only ever be refused - and it was refused with a sentence about a base nobody had
// touched. The plan now refuses that head BY NAME before anything is attempted, with the remedy.
//
// THIS CASE SETS NO FIELD AT ALL (`rebaseable: null` on the stand-in), because GitHub computes it lazily: the refusal
// has to fire from the branch's own history, which is the same condition read locally.
test("a head carrying a merge commit of its base is refused by name with the remedy, and no merge is attempted", { timeout: TEST_TIMEOUT_MS }, async (t) => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null, mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED", rebaseable: null },
    { mergeCommitHead: true },
  );
  try {
    // The fixture is the shape, not a claim about it: the head carries one merge commit its base does not.
    assert.match(git(box.linked, ["log", "--merges", "--oneline", "origin/main..HEAD"]), /Merge branch 'main' into feature/);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    const refusal = text.split("\n").filter((l) => /not rebaseable/.test(l)).join("\n");
    t.diagnostic(`the refusal, verbatim: ${refusal}`);
    assert.match(
      text,
      /land-pr: refused - PR #7 is not rebaseable \(1 merge commit in origin\/main\.\.HEAD\) - the head carries a merge commit of its base, so it cannot be linearised; rebuild it merge-free/,
    );
    assert.match(text, /git log --merges origin\/main\.\.HEAD names each merge to drop, then push the branch/);
    assert.match(text, /and run this again; no merge was attempted, and --squash --admin lands this head as it stands/);
    // NO MERGE IS ASKED FOR: the refusal is the plan's, made before anything is asked of the host on the branch.
    assert.deepEqual(box.calls().filter((l) => l.startsWith("pr merge")), [], "the refused head sends no merge, and no fallback");
    // And nothing moved: the base still carries what it carried, and the branch was not rewritten to suit the tool.
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), git(box.work, ["rev-parse", "main"]));
    assert.equal(git(box.work, ["rev-parse", "origin/feature"]), git(box.work, ["rev-parse", "feature"]));
  } finally {
    box.done();
  }
});

// THE SAME REFUSAL FROM THE HOST'S OWN ANSWER, on a branch whose history really is merge-free: this is the field path
// firing by itself, so neither half of the guard depends on the other.
test("a host that reads the head as rebaseable false is refused by name even when the branch is merge-free", { timeout: TEST_TIMEOUT_MS }, async (t) => {
  const box = await sandbox({ state: "OPEN", mergeCommit: null, mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED", rebaseable: false });
  try {
    assert.equal(git(box.linked, ["rev-list", "--count", "--merges", "origin/main..HEAD"]), "0", "the branch carries no merge commit");
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    t.diagnostic(`the refusal, verbatim: ${text.split("\n").filter((l) => /not rebaseable/.test(l)).join("\n")}`);
    assert.match(text, /land-pr: refused - PR #7 is not rebaseable \(rebaseable: false\) - the head carries a merge commit of its base, so it cannot be linearised; rebuild it merge-free/);
    assert.match(text, /no merge was attempted, and --squash --admin lands this head as it stands/);
    assert.deepEqual(box.calls().filter((l) => l.startsWith("pr merge")), [], "the refused head sends no merge");
  } finally {
    box.done();
  }
});

// THE SENTENCE THE FALLBACK COULD NOT MATCH (queue row 1855). The rebase was refused with "Base branch was modified.
// Review and try the merge again." over a base that had NOT moved (origin/main was 39be9b6 before the attempt and
// 39be9b6 after the refusal, twice), and because that text matched none of rebaseRefused()'s patterns the intended
// squash fallback never fired. It now does - and the tool says, with the sha, that the base did not move, so the
// reader is not left with a cause that is not true.
test("the merge's generic 'Base branch was modified' answer reaches the squash fallback, and the base is proved still", { timeout: TEST_TIMEOUT_MS }, async (t) => {
  const box = await sandbox(
    { state: "OPEN", mergeCommit: null, rebaseable: true },
    { refuseRebase: "GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)" },
  );
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    const shown = text
      .split("\n")
      .filter((l) => /refused the rebase merge|did not move|falling back to|land-pr: merged -|land-pr: done -/.test(l))
      .join("\n");
    t.diagnostic(`the fallback, verbatim:\n${shown}`);
    // The rebase was tried, was refused, and the squash was asked for - the fallback fired on the generic sentence.
    assert.deepEqual(
      box.calls().filter((l) => l.startsWith("pr merge")),
      ["pr merge 7 --rebase --admin", "pr merge 7 --squash --admin"],
      text,
    );
    assert.match(text, /GitHub refused the rebase merge - GraphQL: Base branch was modified\. Review and try the merge again\./);
    // THE BASE DID NOT MOVE, and the tool says so with the sha it asked the merge on, quoting the host's own wording
    // rather than reporting a base that shifted.
    assert.match(text, new RegExp(`origin/main did not move - it is still ${before.slice(0, 7)}, the base this merge was asked on`));
    assert.match(text, /so "the base was modified" is the host's own wording, not this repository's state/);
    assert.match(text, /falling back to --squash --admin/);
    assert.match(text, /done - PR #7 landed at [0-9a-f]{7} via squash/);
    // The landing is real: origin/main carries one squash commit whose tree is the branch's, and the render on top of it.
    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    assert.equal(git(box.work, ["rev-parse", `${merged}^{tree}`]), git(box.work, ["rev-parse", "origin/feature^{tree}"]));
    assert.equal(git(box.work, ["rev-list", "--parents", "-n1", merged]).split(" ").length, 2, "one parent, so a squash not a merge");
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), git(box.work, ["rev-parse", "HEAD"]));
    assert.match(text, /changelog --check reads current - 2 releases/);
  } finally {
    box.done();
  }
});

// THE OTHER HALF OF THE SAME SENTENCE (queue row 1855): here the base REALLY moves between the read and the merge, and
// the refusal is about it. The tool must say so, with both shas, rather than only ever denying the claim.
test("a base that really moved between the read and the merge is reported as moved, with both shas", { timeout: TEST_TIMEOUT_MS }, async (t) => {
  const box = await sandbox(
    { state: "OPEN", mergeCommit: null, rebaseable: true },
    { moveBaseBeforeMerge: { file: "sibling-lane.txt", line: "the sibling landing that reached main\n" } },
  );
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    // The sibling landing really reached main: a commit the lander's own read of the base did not carry.
    const moved = readFileSync(path.join(box.dir, "moved-base.txt"), "utf8").trim();
    t.diagnostic(`the move, verbatim: ${text.split("\n").filter((l) => /origin\/main moved from/.test(l)).join("\n")}`);
    assert.notEqual(moved, before, "the fixture moved the base");
    assert.equal(r.status, 0, text);
    assert.match(
      text,
      new RegExp(`origin/main moved from ${before.slice(0, 7)} to ${moved.slice(0, 7)} while this merge was being attempted, so the refusal is about the base`),
    );
    // And the landing still finishes, on the base as it stands: a squash is safe against a base that moved.
    assert.match(text, /falling back to --squash --admin/);
    assert.match(text, /done - PR #7 landed at [0-9a-f]{7} via squash/);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), git(box.work, ["rev-parse", "HEAD"]));
    assert.match(text, /changelog --check reads current - 2 releases/);
  } finally {
    box.done();
  }
});

// The landing prompt's command, run as written: a squash is the route the reader asked for, so it is asked for
// FIRST and no rebase is tried behind it. The fake host below makes one squash commit whose tree is the branch's,
// which is what the tool must prove before it moves the checkout or renders.
// A NUMBER ANOTHER LANE ALREADY TOOK (row 870's race, re-read under row 1577's rule): main declares 1.1.0 from a
// commit this branch does not carry, and this branch declares 1.1.0 too. The branch's number is not moved to a free
// one on the branch any more - it is TAKEN FROM THE TARGET: the branch's two files are set to main's before the
// merge, the landing lands the change, and the LANDER writes the next number above the target's at the level the
// branch judged. The outcome the reader sees is the same change under the next release, by the one mechanism that
// cannot collide with a sibling landing.
test("a branch whose bump was taken takes the target's number at the merge and lands the next one", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(undefined, { otherLanding: true });
  try {
    const check = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const checkText = `${check.stdout || ""}${check.stderr || ""}`;
    assert.equal(check.status, 0, checkText);
    assert.match(checkText, /land-pr: the branch's bump 1\.1\.0 is not above origin\/main's 1\.1\.0, which no longer matters: the number is the target's, at 1\.2\.0/, "the finding and the number it lands as are named");
    assert.match(checkText, /land-pr: the branch's 1\.1\.0 equals origin\/main's 1\.1\.0; at a minor this landing carries 1\.2\.0/);
    assert.match(checkText, /the branch carries neither a number nor a changelog entry, so neither file is rewritten before the merge/, "nothing is rewritten, because the branch's two files already ARE the target's");
    assert.equal(JSON.parse(git(box.work, ["show", "main:package.json"])).version, "1.1.0", "--check writes nothing");

    const r = await box.run("7", "--squash", "--admin", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${checkText}${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.ok(text.includes("land-pr: the branch carries neither a number nor a changelog entry, so neither file is rewritten before the merge"), text);
    assert.match(text, /land-pr: step the version and the changelog entry: done - wrote 1\.2\.0 into package\.json; no entry was owed; v1\.2\.0 is tagged at [0-9a-f]{7}/);
    assert.match(text, /changelog --check reads current - \d+ releases/);

    // The branch now carries the target's number, and no landing's bump was pushed to it: the number is the merging
    // side's, which is what makes two landings order-independent.
    assert.equal(JSON.parse(git(box.work, ["show", "feature:package.json"])).version, "1.1.0", "the branch carries the target's number");
    assert.doesNotMatch(git(box.work, ["log", "--format=%s", "feature"]), /chore: 1\.2\.0/, "the landing's number is never a branch commit");

    // Main carries the unchanged target under the merge, and the landing's own bump one commit above it, where the
    // release tag anchors the number.
    const state = JSON.parse(readFileSync(box.stateFile, "utf8"));
    const merged = state.view.mergeCommit.oid;
    assert.equal(JSON.parse(git(box.work, ["show", `${merged}:package.json`])).version, "1.1.0", "the merge itself carries the target's number");
    const tagged = git(box.work, ["rev-parse", "v1.2.0^{commit}"]);
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}:package.json`])).version, "1.2.0", "the tag names the commit that first declared 1.2.0");
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}^:package.json`])).version, "1.1.0", "and its parent is the other lane's number");

    // And the changelog's release for 1.2.0 carries this landing, one section above the other lane's 1.1.0.
    const changelog = readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8");
    assert.match(changelog, /## v1\.2\.0 /);
    const section = changelog.slice(changelog.indexOf("## v1.2.0 "), changelog.indexOf("## v1.1.0 "));
    assert.match(section, /squash: feature/, "this landing is named under the number it landed as");
  } finally {
    box.done();
  }
});

// ROW 1578: THE LANDING'S PAGE SWEEP IS THE REPOSITORY'S PAGES, NEVER THE CHECKOUT'S. This host's global ignore file
// carries `reports/`, so every private copy an operator leaves under docs/reports is invisible to `git status` and
// looks exactly like a page to anything that reads the folder. The sweep read the folder, rewrote all of them to the
// landing's number, and then made a commit git refuses (the paths are ignored) - so the landing ended by telling the
// operator they owed a step over files that are not the repository's. 20 of them on the 3.53.1 landing.
test("the sweep rewrites the page the repository carries and leaves the private copy byte-identical", { timeout: TEST_TIMEOUT_MS }, async () => {
  // THE PAGE NAMES THE NUMBER THE LANDING WILL WRITE (row 1582): main has moved to 1.1.0 by another lane, the branch
  // judged a minor, so this landing writes 1.2.0 and the page says so before the merge. The pre-merge alignment then
  // pins the field to the target's 1.1.0 on the branch, and the post-merge write puts 1.2.0 back - which is the
  // rewrite this case proves, together with the private copies it must never touch.
  const box = await buildSandbox(undefined, { reportPage: true, pageClaim: "1.2.0", branchRender: true, otherLanding: true, privateReport: true });
  try {
    const page = path.join(box.work, "docs", "reports", "the-sweep-report.html");
    const priv = path.join(box.work, "docs", "reports", "private-copy.html");
    const linkedPriv = path.join(box.linked, "docs", "reports", "private-copy.html");
    const privBefore = digest(priv);
    const linkedBefore = digest(linkedPriv);
    assert.doesNotMatch(git(box.work, ["status", "--porcelain"]), /private-copy/, "the private copy is invisible to git status");

    // A CONCURRENT LANDING TOOK THE BRANCH'S NUMBER: main declares 1.1.0 from a commit the branch does not carry, so
    // the landing carries 1.2.0 - which is what makes the page write a REWRITE rather than a no-op, and is the
    // shape a real landing meets every day. The squash route is the one a branch behind main can take.
    const r = await box.run("7", "--squash", "--admin", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // 1. THE TRACKED PAGE IS REWRITTEN to the release this landing carries.
    const html = readFileSync(page, "utf8");
    assert.match(html, /<meta name="landing-version" content="1\.2\.0">/, text);
    assert.doesNotMatch(html, /content="1\.(0\.1|1\.0)"/, "the claim is the release that carries the page");
    // The page gate's own sentence, in the wording f66c36f7 (#1651) gave it: the report it compared and the number this
    // landing writes. It read "1 page now names v1.2.0" before that landing, and this assertion was left behind.
    assert.match(text, /land-pr: 1 landing-time report name the release that carries it \(1 in flight at 1\.2\.0, the number this landing writes\)/);

    // 2. THE PRIVATE COPIES ARE BYTE-IDENTICAL, by digest, in both checkouts the sweep can reach.
    assert.equal(digest(priv), privBefore, "the private copy in the primary checkout is untouched");
    assert.equal(digest(linkedPriv), linkedBefore, "and the one in the landing's own tree is untouched");

    // 3. AND THE PRIVATE COPY IS NOT EVEN A CANDIDATE (row 1579). The write's list is git's diff of the pages this
    // landing ADDS, so the folder is never read: there is no rewrite to skip, and nothing to report. (Row 1578 read
    // the folder and said one line about the copies it had skipped; not reading it at all is the stronger form of
    // the same rule, and the byte-identical digests above are what prove the copies were left alone.)
    assert.doesNotMatch(text, /skipped \d+ page under docs\/reports/, "the sweep never looked at the folder");
    assert.doesNotMatch(text, /still to do/, "the landing owes no step");

    // 4. AND IT IS GREEN, on its own record.
    assert.match(text, /land-pr: step the version and the changelog entry: done -/);
    assert.match(text, /land-pr: done - PR #7 landed at/);

    // 5. THE PAGE'S CLAIM IS THE RELEASE THAT CARRIES IT: the report-version gate, at the landed tree, stays green.
    const gate = await runTool(box.work, [path.join(box.work, "tools", "report-landing-version.mjs"), "--ref", "HEAD", "--base", "origin/main"]);
    assert.equal(gate.status, 0, `${gate.stdout}${gate.stderr}`);
    assert.match(gate.stdout, /agrees\s+docs\/reports\/the-sweep-report\.html claims 1\.2\.0, landed as 1\.2\.0 \(v1\.2\.0\)/);
    assert.match(gate.stdout, /PASS/);
    const tagged = git(box.work, ["rev-parse", "v1.2.0^{commit}"]);
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}:package.json`])).version, "1.2.0", "the tag names the commit that first declares 1.2.0");

    // 6. THE PRIVATE COPY IS STILL NOT THE REPOSITORY'S: no landing added it, and nothing is left dirty.
    assert.equal(git(box.work, ["ls-files", "--", "docs/reports"]), "docs/reports/the-sweep-report.html", "the private copy was never added");
    assert.equal(git(box.work, ["status", "--porcelain", "-uno"]), "", "the landing left no tracked change behind");
  } finally {
    box.done();
  }
});

// ROW 1582: THE FIRST ORDINARY FEATURE TO LAND THROUGH THE VERSION-OWNERSHIP TOOLING WAS REFUSED BY ITS OWN PAGE
// GATE (PR #1660). The branch left the bump to the lander, so package.json still declared the base's 3.53.3; the page
// honestly named 3.54.0, the next minor a feat earns; the gate compared the two, called the PAGE the fault, and its
// suggested --write 3.54.0 was a no-op on a page that already said it. The worker escaped only by running
// `node tools/version.mjs apply minor` by hand. The gate now judges the page against the number this landing WILL
// write, so an ordinary change lands green with no manual version command anywhere in the log.
test("a feat branch that leaves the bump to the lander lands green with a page naming the next minor", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(undefined, { noBump: true, reportPage: true, pageClaim: "1.1.0" });
  try {
    // The branch declares the base's number: the shape PR #1660 had, and the half the old gate misread.
    assert.equal(JSON.parse(git(box.work, ["show", "feature:package.json"])).version, "1.0.0");
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // NOTHING ASKED THE WORKER TO BUMP BY HAND: the whole log carries no version command, and no apply ran.
    assert.doesNotMatch(text, /version\.mjs apply/, "the lander writes the number, so no manual bump appears");
    assert.match(text, /land-pr: the landing carries 1\.1\.0 at the minor the branch judged \(the branch's commits\)/);
    assert.match(text, /land-pr: 1 landing-time report name the release that carries it \(1 in flight at 1\.1\.0, the number this landing writes\)/);
    assert.match(text, /land-pr: done - PR #7 landed at [0-9a-f]{7}/);

    // main carries the number, the page that named it before the merge, and the tag on the commit that declares it.
    assert.equal(JSON.parse(git(box.work, ["show", "origin/main:package.json"])).version, "1.1.0");
    assert.match(git(box.work, ["show", "origin/main:docs/reports/the-sweep-report.html"]), /<meta name="landing-version" content="1\.1\.0">/);
    const tagged = git(box.work, ["rev-parse", "v1.1.0^{commit}"]);
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}:package.json`])).version, "1.1.0");

    // The gate at the landed tree agrees, in its own words.
    const gate = await runTool(box.work, [path.join(box.work, "tools", "report-landing-version.mjs"), "--ref", "HEAD", "--base", "origin/main"]);
    assert.equal(gate.status, 0, `${gate.stdout}${gate.stderr}`);
    assert.match(gate.stdout, /agrees\s+docs\/reports\/the-sweep-report\.html claims 1\.1\.0, landed as 1\.1\.0 \(v1\.1\.0\)/);
  } finally {
    box.done();
  }
});

// THE LANDING COPIES A FILE'S BYTES, NEVER ITS CHARACTERS (row 1770). A landing rewrote three PNG captures under
// docs/reports/assets/bugs-page-grouped/ and a second pull request was needed to restore them: the correct file starts
// `89 50 4E 47`, the landed one started `EF BF BD 50 4E 47`, and each grew 78 percent. The pass that did it decodes a
// file as text and writes it back, and its candidate list was the DIRECTORY PREFIX `docs/reports/` - which
// `docs/reports/assets/` is under. This is the whole landing, run for real against the stand-in host, carrying a page
// AND a capture: the page is stamped, the capture is the same bytes on origin/main by hash, length and signature.
test("a landing that carries a capture leaves it byte-identical on origin/main", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(undefined, { reportPage: true, pageClaim: "1.1.0", capture: true });
  try {
    const capture = "docs/reports/assets/bugs-page-grouped/grouped-before.png";
    const source = blobBytes(box.work, `feature:${capture}`);
    assert.equal(source.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "the branch's capture is a real PNG");
    const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.match(text, /land-pr: done - PR #7 landed at [0-9a-f]{7}/);
    // THE PASS STILL RUNS ON THE PAGE THIS LANDING CARRIED: the page gate names it, and the capture beside it is not
    // even a candidate - the extension filter answers before a byte is read, so no refusal line is printed for it.
    assert.match(text, /land-pr: 1 landing-time report name the release that carries it \(1 in flight at 1\.1\.0, the number this landing writes\)/);
    assert.doesNotMatch(text, /grouped-before\.png was not stamped/, "the capture is filtered out by extension, not refused after a read");

    // THE CAPTURE ON main IS THE BRANCH'S CAPTURE, BY EVERY READING THAT MATTERS.
    const landed = blobBytes(box.work, `origin/main:${capture}`);
    assert.equal(landed.length, source.length, `landed ${landed.length} bytes against the branch's ${source.length}`);
    assert.equal(sha(landed), sha(source), "byte-identical: the same sha256 on both sides");
    assert.equal(landed.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "the signature still reads 89 50 4E 47");
    // AND WHAT THE DEFECT WROTE, SO A REGRESSION IS READ AS ITSELF: a decode and re-encode of these bytes is 78 percent
    // larger for a capture of this shape and starts with the replacement character.
    assert.notEqual(Buffer.from(source.toString("utf8"), "utf8").subarray(0, 8).toString("hex"), "89504e470d0a1a0a");

    // The page beside it carries its number, and the gate at the landed tree agrees about the page.
    assert.match(git(box.work, ["show", "origin/main:docs/reports/the-sweep-report.html"]), /<meta name="landing-version" content="1\.1\.0">/);
    const gate = await runTool(box.work, [path.join(box.work, "tools", "report-landing-version.mjs"), "--ref", "HEAD", "--base", "origin/main"]);
    assert.equal(gate.status, 0, `${gate.stdout}${gate.stderr}`);
  } finally {
    box.done();
  }
});

// THE OTHER DIRECTION, same fixture one number further out: 1.2.0 is not a number any level writes above 1.0.0, so
// the landing refuses BEFORE the merge and says which half is wrong. The two numbers (the branch's 1.0.0, the
// landing's 1.1.0) and the exact command are all in the refusal, and the host is asked for its view and nothing else.
test("a page claiming a number the landing will not write is refused, naming both numbers and the fix", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(undefined, { noBump: true, reportPage: true, pageClaim: "1.2.0" });
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    assert.match(
      text,
      /land-pr: refused - 1 finding in the landing-time reports; the branch declares 1\.0\.0 and the number this landing writes is 1\.1\.0/,
    );
    assert.match(text, /mismatch\s+docs\/reports\/the-sweep-report\.html claims 1\.2\.0, but this landing will write 1\.1\.0/);
    assert.match(text, /the page is the half that is wrong: this landing will write 1\.1\.0, not 1\.2\.0 - no level takes origin\/main's 1\.0\.0 to 1\.2\.0/);
    assert.match(text, /fix the page:\s+node tools\/report-landing-version\.mjs --write 1\.1\.0/);
    assert.doesNotMatch(text, /fix the level/, "no level produces the page's number, so the page is the half to fix");
    // Nothing merged, nothing moved, and the host was only asked to read the pull request.
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), before);
    assert.deepEqual(box.calls(), READS());
  } finally {
    box.done();
  }
});

// THE OTHER HALF OF THE SAME RULE: a landing that carries no report page writes none, reads no folder, and still
// finishes green. The empty list is what `pages.length ? pages : null` turned into a licence to sweep the folder.
test("a landing with no report page at all writes no page and still finishes green", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    assert.equal(existsSync(path.join(box.work, "docs", "reports")), false, "the fixture carries no report page");
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.match(text, /land-pr: step the version and the changelog entry: done -/);
    assert.doesNotMatch(text, /skipped \d+ page/, "nothing was skipped, so nothing is said");
    assert.doesNotMatch(text, /still to do/);
    assert.equal(existsSync(path.join(box.work, "docs", "reports")), false, "no page was created");
    assert.match(text, /land-pr: done - PR #7 landed at/);
  } finally {
    box.done();
  }
});

// ROW 1694: ONE STALE STAMP REFUSED EVERY LANDING. A page another landing added named 3.79.4 while the release that
// carried it was 3.79.5, and from that moment `land:pr` refused every branch - including the ones whose diff could not
// reach the page. The gate now reads the page as INHERITED, names the landing that wrote the number and the release
// that carries it, and lands; the one command that repairs it is still `--repair`.
test("a stale stamp on a page the branch does not touch is inherited, named, and does not refuse the landing (row 1694)", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(undefined, { noBump: true, staleOnBase: true });
  try {
    const stale = path.join(box.work, "docs", "reports", "empty-band", "index.html");
    const before = digest(stale);
    assert.match(readFileSync(stale, "utf8"), /content="1\.0\.0"/, "the fixture's page names the number it landed with");
    assert.equal(git(box.work, ["tag", "-l", "v1.0.0"]), "", "and no tag names that number - the 1744 cause");
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    // NAMED, WITH ITS LANDING AND ITS RELEASE, AND NOT THIS BRANCH'S.
    assert.match(text, /land-pr: 1 landing-time report on origin\/main name a release that does not carry it, and this branch does not touch it - inherited, not this branch's\b/);
    assert.match(text, /inherited\s+docs\/reports\/empty-band\/index\.html claims 1\.0\.0, but the release that carries it is 1\.1\.0 \(v1\.1\.0 at [0-9a-f]{10}\) - inherited:/);
    assert.match(text, /under the number 1\.0\.0 its landing wrote at [0-9a-f]{10}, which no release tag names/);
    assert.match(text, /this change does not touch the page, so it is not this branch's to repair/);
    assert.match(text, /node tools\/report-landing-version\.mjs --repair restores the release that first carried each page/);
    // THE LANDING WENT ON: it wrote and tagged its own number, and left the other landing's page byte-identical.
    assert.match(text, /land-pr: done - PR #7 landed at/);
    assert.equal(git(box.work, ["rev-parse", "v1.2.0^{commit}"]).length, 40, "the landing's own release is tagged");
    assert.equal(digest(stale), before, "the landing never restamps a page another landing owns");
    assert.doesNotMatch(text, /land-pr: refused - \d+ finding/, "the inherited page refused nothing");
  } finally {
    box.done();
  }
});

test("--squash lands the PR as one squash commit, with the admin bypass, and never tries the rebase first", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    const before = git(box.work, ["rev-parse", "main"]);
    const r = await box.run("7", "--squash", "--admin", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // Same pin as the fallback case above, read after the landing: the answer names the short sha and then the full
    // merge commit, which is what the host recorded, so the assertion reads that oid instead of assuming a width.
    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;

    assert.deepEqual(box.calls().filter((l) => l.startsWith("pr merge")), ["pr merge 7 --squash --admin"], text);
    assert.match(text, new RegExp(`land-pr: merged - PR #7 is MERGED at ${merged.slice(0, 7)} \\(merge commit ${merged}\\) via squash`));
    assert.match(text, /the merged tree [0-9a-f]{7} is byte-identical to the branch tip [0-9a-f]{7}/);
    assert.match(text, /changelog --check reads current - 2 releases/);
    assert.match(text, /done - PR #7 landed at [0-9a-f]{7} via squash/);

    assert.equal(git(box.work, ["rev-parse", `${merged}^{tree}`]), git(box.work, ["rev-parse", "origin/feature^{tree}"]), "the squash carried the branch whole, as the landing aligned it");
    assert.equal(git(box.work, ["rev-list", "--parents", "-n1", merged]).split(" ").length, 2, "one parent, so a squash not a merge");
    assert.notEqual(git(box.work, ["rev-parse", "HEAD"]), before, "the primary checkout moved to the landed tip");
  } finally {
    box.done();
  }
});

// The defect this file's newest half exists for: the panel commits a reaped run's files as
// `wip: row <id> salvaged from run <run>`, and a rebase merge replays that machine subject onto main as its own
// commit. The landing folds it into the commit that follows it, before the merge, and names the fold.
test("a salvage commit is folded into its successor before the merge, and main carries no wip: subject", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(undefined, { salvage: true });
  try {
    assert.match(git(box.work, ["log", "--format=%s", "feature"]), /wip: row 1112 salvaged from run run_/, "the fixture starts as the defect");

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.match(
      text,
      /land-pr: folded [0-9a-f]{7} "wip: row 1112 salvaged from run run_[0-9a-f]+" into [0-9a-f]{7} "feat: the capability this landing carries, and its version"/,
      "the land log names the commit folded and the commit it was folded into",
    );
    assert.match(text, /land-pr: the branch feature was rewritten [0-9a-f]{7} -> [0-9a-f]{7} and force-pushed to origin/);
    assert.match(text, /the merged tree [0-9a-f]{7} is byte-identical to the branch tip [0-9a-f]{7}/, "the byte-identical-tree proof still runs");
    assert.match(text, /changelog --check reads current - 2 releases/);

    // The branch the merge carried no longer has the machine commit, and no content moved: the tip's tree is the
    // one the branch had before the fold.
    assert.doesNotMatch(git(box.work, ["log", "--format=%s", "origin/feature"]), /wip:|salvaged from run/, "the folded branch carries no machine subject");
    // The aligned tip carries the target's number, and the fold's own line is the tree proof: this case is about the
    // machine subject leaving the branch, not about either file's content.
    assert.equal(JSON.parse(git(box.work, ["show", "origin/feature:package.json"])).version, "1.0.0", "the aligned tip carries the target's number");
    assert.match(text, /the tip's tree is unchanged at [0-9a-f]{7}/, "the fold proved the content did not move");

    // main carries the fold's successor, not the salvage commit, at the branch's own tree.
    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    assert.doesNotMatch(git(box.work, ["log", "--format=%s", "origin/main"]), /wip:|salvaged from run/, "the base never carries the salvage subject");
    assert.equal(git(box.work, ["rev-parse", `${merged}^{tree}`]), git(box.work, ["rev-parse", "origin/feature^{tree}"]), "the landing carried the branch whole");

    // And the release the landing rendered lists the feature commit, never the machine one.
    const changelog = readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8");
    const section = changelog.slice(changelog.indexOf("## v1.1.0 "), changelog.indexOf("## v1.0.0 "));
    assert.match(section, /feat: the capability this landing carries, and its version/);
    assert.doesNotMatch(section, /wip:|salvaged from run/);
  } finally {
    box.done();
  }
});

// --check reports the fold the landing would make and writes nothing: the branch, the remote and the file are
// exactly where the check found them.
test("--check reports the fold it would make and writes nothing", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(undefined, { salvage: true });
  try {
    const before = git(box.linked, ["rev-parse", "HEAD"]);
    const r = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.match(text, /land-pr: would fold [0-9a-f]{7} "wip: row 1112 salvaged from run run_[0-9a-f]+" into [0-9a-f]{7} "feat: the capability this landing carries, and its version" so no salvage subject reaches main \(--check writes nothing\)/);
    assert.equal(git(box.linked, ["rev-parse", "HEAD"]), before, "the check rewrote nothing");
    assert.match(git(box.work, ["log", "--format=%s", "origin/feature"]), /wip: row 1112/, "the remote branch is untouched");
  } finally {
    box.done();
  }
});

// Row 1197. A merge that keeps the base's CHANGELOG.md instead of the branch's is not a landing that lost content:
// the branch carried a render made before it landed, and the render below rewrites the file at the merged tip. The
// defect was that the tree proof stopped the run BEFORE the tag move and the render, so one repairable file
// stranded the two steps that finish a landing. This proves the repaired shape end to end, and the case above
// (a squash that dropped package.json) proves real content still stops with the honest sentence.
test("a merge that differs only in CHANGELOG.md finishes whole: the delta is named, the tag moves and the render is current", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox({ state: "OPEN", mergeCommit: null }, { branchRender: true, dropChangelog: true });
  try {
    const branchTip = git(box.linked, ["rev-parse", "HEAD"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // The proof failed on that one file, the run named the delta, and it did not stop. The sentence names the files
    // this landing writes (the wording queue row 1593 gave it in 7611eecb), so this expects the list and the one path
    // in it rather than the bare "only in CHANGELOG.md" it read before that landing.
    assert.match(text, /the merged tree [0-9a-f]{7} differs from the branch tip [0-9a-f]{7} only in the files this landing writes \(M\s+CHANGELOG\.md\)/);
    assert.match(text, /M\s+CHANGELOG\.md/);
    assert.doesNotMatch(text, /did not carry the branch whole/);

    // The fixture really is the defect: the merge dropped that file and nothing else. The branch tip the proof
    // compares with is the ALIGNED one (the landing rewrote its two files before the merge and pushed them), so the
    // delta is read against the branch as it stands now.
    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    const aligned = git(box.work, ["rev-parse", "feature"]);
    assert.notEqual(git(box.work, ["rev-parse", `${merged}^{tree}`]), git(box.work, ["rev-parse", `${aligned}^{tree}`]));
    assert.deepEqual(git(box.work, ["diff", "--name-only", aligned, merged]).split("\n").filter(Boolean), ["CHANGELOG.md"]);

    // The two steps the defect used to strand ran in the same run: the release tag anchors the commit that declares
    // the number (the landing's own bump, one above the merge), and the render is pushed.
    const tagged = git(box.work, ["rev-parse", "v1.1.0^{commit}"]);
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}:package.json`])).version, "1.1.0", "the release tag names the commit that declares it");
    git(box.work, ["merge-base", "--is-ancestor", merged, tagged]);
    assert.ok(text.includes(`tag v1.1.0 at ${tagged.slice(0, 7)}`), text);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), git(box.work, ["rev-parse", "HEAD"]), "the render is pushed");

    // The render repaired the file, and the check says so on its own exit code.
    const check = await runTool(box.work, ["tools/changelog.mjs", "--check"]);
    assert.equal(check.status, 0, `${check.stdout}${check.stderr}`);
    assert.match(readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8"), /## v1\.1\.0 /);
  } finally {
    box.done();
  }
});

// Row 1257's third shape: a tag for the version the landing carries whose commit neither the base nor the branch can
// reach. It used to surface AFTER the merge, as a check that refused over a landing already made. It is refused
// BEFORE the merge now, with the tag, the commit and the branch named.
test("a stranded claim is moved onto the commit that declares the number, and the landing completes", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(undefined, { strandedTag: true });
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const branchBefore = git(box.linked, ["rev-parse", "HEAD"]);
    const stranded = git(box.work, ["rev-parse", "v1.1.0^{commit}"]);
    assert.notEqual(stranded, branchBefore, "the fixture starts as the defect: the tag names a commit the branch does not carry");
    assert.notEqual(stranded, before, "and the base does not carry it either");

    // THE CLAIM IS NOT A BLOCKER ANY MORE (row 1577). The landing writes its own anchor at the commit that declares
    // the number, so a tag the target does not carry - a rebase dangled it - is moved, and the note names both
    // commits: where it was claimed, and where the number is declared now.
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.ok(text.includes(`v1.1.0 was claimed at ${stranded.slice(0, 7)}, which origin/main does not carry, so the tag is moved to`), text);

    const tagged = git(box.work, ["rev-parse", "v1.1.0^{commit}"]);
    assert.notEqual(tagged, stranded, "the claim does not survive the landing");
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}:package.json`])).version, "1.1.0", "the tag names the commit that declares 1.1.0");
    assert.equal(peeled(box), tagged, "and origin's tag names it");
    assert.notEqual(git(box.work, ["rev-parse", "origin/main"]), before, "the merge was made");
    assert.deepEqual(box.calls().filter((l) => l.startsWith("pr merge")), ["pr merge 7 --rebase --admin"], "and it was asked for once");

    // --check writes nothing: it reports the number and the entry it would write, and moves no tag.
    const check = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const checkText = `${check.stdout || ""}${check.stderr || ""}`;
    assert.equal(check.status, 0, checkText);
    assert.equal(git(box.work, ["rev-parse", "v1.1.0^{commit}"]), tagged, "the check moved no tag");
  } finally {
    box.done();
  }
});

// The same refusal on the SQUASH route, which no case above drives. The read happens before the merge and does not
// depend on the method, and on this route it has to be right: a squash commit carries the branch's TREE and never
// the branch's commit, so the one tag this landing may move (the branch's own anchor) and the one it must refuse
// look alike from the base afterwards. Nothing is skipped here: the run names the tag, the commit and the branch,
// sends no merge at all, and leaves the base and the branch where they were.
test("a stranded claim on the squash route is moved too, and the squash asks for the branch", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(undefined, { strandedTag: true });
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const stranded = git(box.work, ["rev-parse", "v1.1.0^{commit}"]);
    assert.notEqual(stranded, before, "the fixture starts as the defect");

    const r = await box.run("7", "--squash", "--admin", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    assert.ok(text.includes(`v1.1.0 was claimed at ${stranded.slice(0, 7)}, which origin/main does not carry, so the tag is moved to`), text);
    assert.deepEqual(box.calls().filter((l) => l.startsWith("pr merge")), ["pr merge 7 --squash --admin"], "the squash route kept the claim");

    const tagged = git(box.work, ["rev-parse", "v1.1.0^{commit}"]);
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}:package.json`])).version, "1.1.0");
    assert.equal(peeled(box), tagged);
  } finally {
    box.done();
  }
});

// BUG #9 (queue row 1596): A MERGE ON A MOVED BASE IS PROVED, NOT REFUSED. The base advances between the lander's
// alignment and its merge, and the branch carries two commits, so the merged commit's first parent is a REPLAYED
// commit: the old proof compared the tip and `merge-tree` of that parent, neither could match, and the version,
// render and tag steps never ran. Here the landing finishes all three and says which base it resolved.
test("a base that moves between the alignment and the merge still lands, and the version, render and tag steps run", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null },
    {
      twoCommits: true,
      advanceBase: {
        "tools/report-landing-version.mjs": "// the sibling landing's own edit to the lander's tool\n",
        "tools/changelog.mjs": "// and to the renderer the landing runs after the merge\n",
      },
    },
  );
  try {
    const branchTip = git(box.linked, ["rev-parse", "HEAD"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // THE FIXTURE IS THE DEFECT: the merge is on the moved base, its tree is not the branch tip's, and the comparison
    // the proof used to make cannot produce a tree at all.
    const merged = JSON.parse(readFileSync(box.stateFile, "utf8")).view.mergeCommit.oid;
    assert.notEqual(git(box.work, ["rev-parse", `${merged}^{tree}`]), git(box.work, ["rev-parse", `${branchTip}^{tree}`]), "the base moved under the merge");
    const firstParent = git(box.work, ["rev-parse", `${merged}^1`]);
    let oldComparison = null;
    try {
      oldComparison = git(box.work, ["merge-tree", "--write-tree", "--no-messages", firstParent, branchTip]);
    } catch {
      oldComparison = null;
    }
    assert.equal(oldComparison, null, "merge-tree of the first parent and the tip cannot produce a tree here");

    // THE FIX: the proof resolves the base that produced the merge, and the landing is not stopped.
    assert.match(text, /land-pr: the merged tree [0-9a-f]{7} is the merge of [0-9a-f]{7} and the branch tip [0-9a-f]{7}/, text);
    assert.doesNotMatch(text, /did not carry the branch whole/);

    // THE THREE STEPS THAT USED TO BE STRANDED, judged by the state they leave.
    const tagged = git(box.work, ["rev-parse", "v1.1.0^{commit}"]);
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}:package.json`])).version, "1.1.0", "the release tag names the commit that declares the number");
    assert.match(text, /tag v1\.1\.0 at /, text);
    const check = await runTool(box.work, ["tools/changelog.mjs", "--check"]);
    assert.equal(check.status, 0, `${check.stdout}${check.stderr}`);
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), git(box.work, ["rev-parse", "HEAD"]), "the render is pushed");
    assert.match(readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8"), /## v1\.1\.0 /);
  } finally {
    box.done();
  }
});

// THE PROOF IS NOT LOOSENED (queue row 1596, bug #9). The same moved base, but the merge GitHub reports does not carry
// a file the branch added: the resolved proof must stop the landing and name that path - the tag move and the render
// are owed, and the primary checkout is not fast-forwarded over a merge nothing can vouch for.
test("a merge that dropped a path the branch carries still refuses, and names the path", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null },
    {
      twoCommits: true,
      dropPath: "lib/capability.js",
      advanceBase: { "tools/changelog.mjs": "// the sibling landing's own edit to the renderer\n" },
    },
  );
  try {
    const before = git(box.work, ["rev-parse", "HEAD"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.notEqual(r.status, 0, text);

    // THE MERGE HAPPENED - it cannot be undone - and the proof refused it by the path it lost. The step that refuses is
    // the lineage one (queue row 1753), and its sentence carries the path and the remedy.
    assert.equal(box.calls().filter((line) => line.startsWith("pr merge")).length, 1, text);
    assert.match(text, /the merge's lineage/, text);
    assert.match(text, /MERGED but does not carry this branch/, text);
    assert.match(text, /dropped or changed lib\/capability\.js/, text);
    assert.match(text, /nothing was fast-forwarded or rendered/, text);

    // AND THE STEPS THAT FINISH A LANDING DID NOT RUN: the checkout is where it was, and no release was rendered.
    assert.equal(git(box.work, ["rev-parse", "HEAD"]), before, "the primary checkout was not fast-forwarded");
    assert.doesNotMatch(readFileSync(path.join(box.work, "CHANGELOG.md"), "utf8"), /## v1\.1\.0 /);
    // The release tag is still the branch's own claim, which no merged commit carries: the landing did not move it.
    const tagged = git(box.work, ["rev-parse", "v1.1.0^{commit}"]);
    let onBase = true;
    try {
      git(box.work, ["merge-base", "--is-ancestor", tagged, "origin/main"]);
    } catch {
      onBase = false;
    }
    assert.equal(onBase, false, "the tag was not moved onto a release nothing proved");
  } finally {
    box.done();
  }
});

// BUG #10 (queue row 1596): THE ALIGNMENT RUNS BEFORE THE ONE CONFLICT IT SETTLES. main moved over the branch's own
// version bump and changelog, GitHub reads the pull request CONFLICTING over exactly those files, and the old order
// refused it before the alignment could take them from the base - the only way through was a hand rebase and a
// force-push. Here the lander aligns, GitHub recomputes the pull request as MERGEABLE after that push, and the landing
// finishes with no hand step.
test("a PR conflicting only over the files the lander rewrites is aligned first and lands, with no hand step", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" },
    { baseBumped: "1.0.1", recomputeOnPush: { mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" } },
  );
  try {
    // THE FIXTURE IS THE DEFECT: this clone's own merge of the base and the branch conflicts over the root version
    // file alone, and that is a file the landing rewrites.
    const conflict = conflictedPaths({ root: box.linked, base: "origin/main", tip: "feature" });
    assert.equal(conflict.ok, true, conflict.why);
    assert.deepEqual(conflict.paths, ["package.json"], "the conflict is over the lander's own file and nothing else");

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // THE ORDER: the conflict is named as the alignment's to settle, and the merge comes AFTER the alignment.
    const aligned = text.indexOf("reads CONFLICTING against main only over the files this landing writes (package.json)");
    const mergedAt = text.indexOf("land-pr: merged - PR #7");
    assert.ok(aligned >= 0, text);
    assert.ok(mergedAt > aligned, `the merge must come after the alignment, not before it:\n${text}`);
    assert.match(text, /the branch's package\.json version line and CHANGELOG\.md are taken from origin\/main/);
    assert.doesNotMatch(text, /refused - PR #7 is CONFLICTING/);

    // AND THE LANDING IS WHOLE: the next minor is written, tagged and rendered.
    assert.equal(JSON.parse(git(box.work, ["show", "origin/main:package.json"])).version, "1.1.0");
    const tagged = git(box.work, ["rev-parse", "v1.1.0^{commit}"]);
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}:package.json`])).version, "1.1.0");
    const check = await runTool(box.work, ["tools/changelog.mjs", "--check"]);
    assert.equal(check.status, 0, `${check.stdout}${check.stderr}`);
    assert.equal(box.calls().filter((line) => line.startsWith("pr merge")).length, 1, "one merge, and only after the alignment");
  } finally {
    box.done();
  }
});

// QUEUE ROW 1737: THE RE-ALIGN PATH REFUSED ON A CONFLICTING FIELD READ SECONDS AFTER ITS OWN FORCE-PUSH. GitHub
// recomputes mergeability asynchronously and serves the pre-push answer until it does (measured on PR #1817: CONFLICTING
// for the replaced head at 276 ms and 672 ms, MERGEABLE for the pushed head at 2711 ms). The stand-in host here does
// exactly that - it keeps answering the PRE-PUSH view, field and head sha, for its first reads after a head write - so
// this case is the row's own reproduction in a repository: the branch is clean, the field says CONFLICTING for the head
// the alignment replaced, and the landing must wait the answer out and merge. A read that does not poll refuses here,
// which is what makes this case fail on the old code.
test("a CONFLICTING answer that names the head this run's own push replaced is waited out, not refused (row 1737)", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" },
    { baseBumped: "1.0.1", staleOnPush: { reads: 2, then: { mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" } } },
  );
  try {
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);
    // NO REFUSAL ABOUT A CONFLICT, and one merge on the base.
    assert.doesNotMatch(text, /refused - PR #7 is CONFLICTING/, text);
    assert.deepEqual(box.calls().filter((line) => line.startsWith("pr merge")), ["pr merge 7 --rebase --admin"]);

    // WHAT IT WAITED, QUOTED: the polls, their answers, the head each answer described, and the elapsed time.
    const settled = text.match(
      /land-pr: GitHub's mergeable settled to MERGEABLE for head ([0-9a-f]{7}) on re-read (\d+) of (\d+) after (\d+\.\d)s: (.+)$/m,
    );
    assert.ok(settled, `the landing must say what it waited:\n${text}`);
    const [, head, polls, pollsTotal, elapsed, trail] = settled;
    assert.equal(polls, "3", `three reads: two stale, one about the pushed head:\n${text}`);
    assert.equal(pollsTotal, "3");
    assert.ok(Number(elapsed) >= 6, `the two stale answers were waited out on the 2 s and 4 s backoff, not re-read at once: ${elapsed}s`);

    // THE STALE ONES NAME ANOTHER COMMIT: the pre-push head, still answered CONFLICTING/DIRTY. The last names the head
    // the landing pushed and the answer it settled on. A read that took the first answer would have refused on poll 1.
    const parts = trail.split(", ");
    assert.equal(parts.length, 3, trail);
    assert.match(parts[0], /^\d+\.\ds CONFLICTING \(mergeStateStatus DIRTY\) for head [0-9a-f]{7}$/, trail);
    assert.match(parts[1], /^\d+\.\ds CONFLICTING \(mergeStateStatus DIRTY\) for head [0-9a-f]{7}$/, trail);
    assert.match(parts[2], /^\d+\.\ds MERGEABLE( \(mergeStateStatus [A-Z]+\))? for head [0-9a-f]{7}$/, trail);
    const when = parts.map((p) => Number(p.split("s ")[0]));
    assert.ok(when[0] < when[1] && when[1] < when[2], `the reads are separated by the backoff, not taken at once: ${trail}`);
    const staleHead = parts[0].slice(-7);
    assert.notEqual(staleHead, head, "the stale answers must describe a head other than the one the landing pushed");
    assert.ok(parts[2].endsWith(head), trail);
    assert.equal(parts[1].slice(-7), staleHead, "both stale answers describe the same pre-push head");

    // AND IT REALLY LANDED: the branch's own file and the target's number are on main together.
    assert.match(git(box.work, ["show", "origin/main:lib/capability.js"]), /the one this landing carries/);
    assert.equal(JSON.parse(git(box.work, ["show", "origin/main:package.json"])).version, "1.1.0");
  } finally {
    box.done();
  }
});

// THE ALLOWANCE MUST NOT SWALLOW A REAL CONFLICT (queue row 1737): the same shape, but the field settles on CONFLICTING
// for the head the landing itself pushed. The refusal must come only after the whole named backoff, must quote BOTH
// fields for that head, and must say how long it waited - a real conflict is still a refusal, and it is the right one.
test("a head write that really is conflicting is refused only after the settled read, quoting both fields and the wait (row 1737)", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" },
    { baseBumped: "1.0.1", staleOnPush: { reads: 1, then: { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" } } },
  );
  try {
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    // THE FIELDS, QUOTED, FOR THE SETTLED READ.
    assert.match(text, /the branch was aligned and pushed, but the landing stopped - PR #7 is CONFLICTING against main \(mergeable CONFLICTING\)/, text);
    assert.match(text, /it re-read GitHub's mergeable field 4 times over \d+\.\ds \(backoff 2s, 4s, 8s\)/, text);
    // Every read named the head this run pushed, so the last answer is the field's verdict on that commit, not a stale
    // one: the trail's tail is CONFLICTING (mergeStateStatus DIRTY) for it.
    const trail = text.match(/it re-read GitHub's mergeable field 4 times over \d+\.\ds \(backoff 2s, 4s, 8s\): (.+)$/m)[1];
    const parts = trail.split(", ");
    assert.equal(parts.length, 4, trail);
    assert.match(parts[3], /^\d+\.\ds CONFLICTING \(mergeStateStatus DIRTY\) for head [0-9a-f]{7}$/, trail);
    assert.equal(parts[3].slice(-7), parts[2].slice(-7), "the last two answers describe the same head, and it is the pushed one");
    assert.ok(Number(text.match(/over (\d+\.\d)s/)[1]) >= 14, `the whole 2 s, 4 s, 8 s backoff must be waited: ${text.match(/over (\d+\.\d)s/)[1]}s`);
    // NOTHING WAS MERGED, and the tip the run pushed is still what origin carries.
    assert.deepEqual(box.calls().filter((line) => line.startsWith("pr merge")), [], "a settled conflict sends no merge");
    assert.equal(JSON.parse(git(box.work, ["show", "origin/main:package.json"])).version, "1.0.1");
  } finally {
    box.done();
  }
});

// A HEAD WRITE THAT NEVER SETTLES IS A BOUNDED REFUSAL, NOT A HANG (queue row 1737): the field answers UNKNOWN for the
// head the landing pushed, for ever. The read must stop at its own ceiling and refuse as UNKNOWN, quoting the polls and
// the elapsed time - never a guess, and never an unbounded wait.
test("a head write whose field never settles is refused inside the ceiling, and the refusal says how long it waited (row 1737)", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" },
    { baseBumped: "1.0.1", staleOnPush: { reads: 1, then: { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" } } },
  );
  try {
    const started = Date.now();
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    assert.match(text, /the branch was aligned and pushed, but the landing stopped - GitHub has not finished computing whether PR #7 can merge \(mergeable UNKNOWN, mergeStateStatus UNKNOWN\)/, text);
    const waited = text.match(/it re-read GitHub's mergeable field (\d+) times over (\d+\.\d)s \(backoff 2s, 4s, 8s\): (.+)$/m);
    assert.ok(waited, text);
    assert.equal(waited[1], "4", "one read plus the three named waits, and then the ceiling");
    assert.ok(Number(waited[2]) >= 14, `the ceiling is the whole 2 s, 4 s, 8 s backoff: ${waited[2]}s`);
    assert.match(waited[3], /UNKNOWN( \(mergeStateStatus UNKNOWN\))? for head [0-9a-f]{7}$/, waited[3]);
    assert.ok(Date.now() - started < 120_000, "a settle that never settles must still be bounded");
    assert.deepEqual(box.calls().filter((line) => line.startsWith("pr merge")), []);
  } finally {
    box.done();
  }
});

// ---------- the base that moves under a landing (queue row 1825) ----------
//
// Row 1816's landing (PR #1837, 3.92.18) was refused twice by this tool while its worker waited: first on
// `mergeable UNKNOWN`, which is GitHub saying "not yet" rather than "no", and then on `CONFLICTING` AFTER the lander's
// own realignment, because main had moved over the branch's number a second time. The worker reset onto main,
// re-cherry-picked, re-bumped and landed by hand. The four cases below are the four facts that make that impossible,
// each one a real `node tools/land-pr.mjs` run against a real repository and a stand-in host: the wait, the retry,
// the conflict that is really a conflict, and the bound.

test("an UNKNOWN answer is waited on until GitHub computes MERGEABLE, and the landing that follows finishes", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" },
    { baseBumped: "1.0.1", unknownReads: 3 },
  );
  try {
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // THE WAIT, QUOTED: the field GitHub had not computed, the stated backoff, and the head each read described.
    const waited = text.match(/^land-pr: GitHub had not computed PR #7's mergeability.*$/m);
    assert.ok(waited, `the landing must say what it waited for:\n${text}`);
    assert.match(waited[0], /3 reads over \d+\.\ds \(backoff 2s, 4s, 8s\):/);
    assert.match(
      waited[0],
      /UNKNOWN for head [0-9a-f]{7}, \d+\.\ds UNKNOWN for head [0-9a-f]{7}, \d+\.\ds MERGEABLE \(mergeStateStatus CLEAN\)/,
    );
    assert.doesNotMatch(text, /land-pr: refused/, "an UNKNOWN answer is waited on, never refused");

    // AND THE LANDING THAT FOLLOWS: one merge, and main carries the branch and the number above the moved base.
    assert.deepEqual(box.calls().filter((line) => line.startsWith("pr merge")), ["pr merge 7 --rebase --admin"]);
    assert.match(git(box.work, ["show", "origin/main:lib/capability.js"]), /the one this landing carries/);
    assert.equal(JSON.parse(git(box.work, ["show", "origin/main:package.json"])).version, "1.1.0");
  } finally {
    box.done();
  }
});

// THE ROW'S OWN REPRODUCTION, in a repository: the branch reads CONFLICTING over the file the landing rewrites, the
// lander realigns, and main moves over that same file AGAIN while the answer to the lander's own push is being read.
// The old code refused there and sent the worker to a hand rebase; the loop realigns a second time, re-derives the
// number from the base as it now is, and lands.
test("a CONFLICTING caused by a base that moves under the realignment is realigned again and lands, both attempts named (row 1825)", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" },
    { baseBumped: "1.0.1", conflictOnPush: { moves: 1 } },
  );
  try {
    // THE FIXTURE IS THE DEFECT, read from git: the conflict really is over the file the landing rewrites.
    assert.deepEqual(conflictedPaths({ root: box.linked, base: "origin/main", tip: "feature" }).paths, ["package.json"]);

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // BOTH ATTEMPTS, NAMED, IN ORDER, AND BOTH BEFORE THE MERGE.
    const first = text.indexOf("attempt 1 of 3");
    const second = text.indexOf("attempt 2 of 3");
    const mergedAt = text.indexOf("land-pr: merged - PR #7");
    assert.ok(first >= 0, `the first realignment must name its attempt:\n${text}`);
    assert.ok(second > first, `the second realignment must be named and come after the first:\n${text}`);
    assert.ok(mergedAt > second, `the merge comes after the retry, not before it:\n${text}`);
    assert.match(text, /origin\/main moved from [0-9a-f]{7} to [0-9a-f]{7}/);
    assert.match(text, /the branch was re-aligned onto origin\/main's 1\.0\.2/);

    // THE BASE REALLY MOVED TWICE, AND THE LANDING WROTE ONE NUMBER ABOVE THE LAST MOVE.
    const subjects = git(box.work, ["log", "--format=%s", "origin/main"]).split("\n");
    assert.ok(subjects.includes("chore: 1.0.1 - the version this landing carries"), subjects.join(" | "));
    assert.ok(subjects.includes("chore: 1.0.2 - the version this landing carries"), `the second move is on main:\n${subjects.join("\n")}`);
    assert.ok(subjects.includes("chore: 1.1.0 - the version this landing carries"), `the landing's own number is on main:\n${subjects.join("\n")}`);
    assert.equal(box.calls().filter((line) => line.startsWith("pr merge")).length, 1, "one merge, and only after the retry");
    assert.match(git(box.work, ["show", "origin/main:lib/capability.js"]), /the one this landing carries/);
  } finally {
    box.done();
  }
});

// THE HARD LIMIT: a conflict the alignment cannot settle is still a refusal, with its own words, and no realignment
// is spent on it. main here moves over a file the BRANCH also changed - the same lines on both sides - so the answer
// after the lander's own alignment is CONFLICTING over a path it does not rewrite.
test("a REAL conflict is still refused with its own words, and no realignment is spent on it (row 1825)", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" },
    { conflictOnPush: { moves: 1, file: "lib/capability.js" } },
  );
  try {
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);

    // THE PATH, THE CAUSE AND THE REMEDY, in the refusal's own sentence.
    assert.match(text, /the branch was aligned and pushed, but the landing stopped - PR #7 is CONFLICTING/, text);
    assert.match(text, /lib\/capability\.js is not a file this landing rewrites/, text);
    assert.match(text, /the same lines changed on both sides/, text);
    assert.match(text, /rebase the branch onto origin\/main by hand, resolve lib\/capability\.js/, text);
    // NOT ONE REALIGNMENT BEYOND THE FIRST, AND NO MERGE: a real conflict is not something a rewrite settles.
    assert.doesNotMatch(text, /attempt 1 of 3/, "a real conflict is never re-aligned");
    assert.deepEqual(box.calls().filter((line) => line.startsWith("pr merge")), []);
    assert.equal(JSON.parse(git(box.work, ["show", "origin/main:package.json"])).version, "1.0.0", "the base carries nothing this landing wrote");
  } finally {
    box.done();
  }
});

// THE BOUND, HIT: the base moves over the branch's number after EVERY realignment, so the branch can never be proved
// on a base that holds still. Three realignments and then a refusal that names the bound, both shas, and the exact
// remedy - never a fourth attempt, and never a loop with no end.
test("the attempt bound is hit and the refusal names the bound, what moved and the remedy (row 1825)", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" },
    { baseBumped: "1.0.1", conflictOnPush: { moves: 9 } },
  );
  try {
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);

    // THREE ATTEMPTS, AND THE FOURTH ANSWER IS THE REFUSAL - naming the bound, both shas and the remedy.
    assert.match(text, /attempt 3 of 3/, text);
    assert.match(text, /still reads CONFLICTING over package\.json after 3 re-alignments \(the bound is 3\)/, text);
    assert.match(text, /origin\/main moved from [0-9a-f]{7} to [0-9a-f]{7}/, text);
    assert.match(text, /Remedy: git fetch origin main/, text);
    assert.match(text, /npm run land:pr -- 7 again/, text);
    assert.doesNotMatch(text, /attempt 4/, "the loop is bounded, and it must not take a fourth");
    assert.deepEqual(box.calls().filter((line) => line.startsWith("pr merge")), [], "nothing was merged on a base that never held still");
    assert.equal(JSON.parse(git(box.work, ["show", "origin/main:package.json"])).version.indexOf("1.0."), 0, "main carries only the sibling bumps");
  } finally {
    box.done();
  }
});

// BUG #13 (queue row 1598): THE LANDER RE-READS THE BASE BETWEEN ITS RECEIPT PRE-FLIGHT AND THE MERGE. Measured on PR
// #1678 attempt 1: the alignment and the receipt pre-flight were green, and the merge then answered "Pull Request has
// merge conflicts" because main moved during the ~13 min window; attempt 2 landed only because main stayed quiet.
// The fixture's own test file is the sibling landing: the receipt runs it inside the throwaway rebase, and it pushes a
// commit to the fixture's origin main - a REAL advance inside the pre-flight window, not a state flag. The lander must
// see it, re-align onto the new base, prove the receipt again on it, and merge only there.
test("a base that advances while the receipt is being proved is re-aligned and proved again before the merge", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox({ state: "OPEN", mergeCommit: null }, { preflightAdvance: true });
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // THE BASE REALLY MOVED, inside the window, and the fixture names the commit it moved to.
    const moved = readFileSync(path.join(box.dir, "preflight-base.txt"), "utf8").trim();
    assert.notEqual(moved, before, "the pre-flight's own test run did not advance main, so this case would prove nothing");

    // TWO RECEIPTS, ON TWO BASES: the run-once line names the base each pre-flight rebased onto.
    const runOnce = [...text.matchAll(/the touched tests were run once, on the rebase of the branch onto origin\/main at ([0-9a-f]{7})/g)].map((m) => m[1]);
    assert.equal(runOnce.length, 2, `the receipt must be taken twice, once on each base:\n${text}`);
    assert.equal(runOnce[0], before.slice(0, 7), "the first receipt proved the base that was there when it started");
    assert.equal(runOnce[1], moved.slice(0, 7), "the second receipt proved the base the branch was re-aligned onto");

    // THE RE-ALIGN, NAMED, AND BEFORE THE MERGE.
    const realigned = text.indexOf(`origin/main moved from ${before.slice(0, 7)} to ${moved.slice(0, 7)}`);
    const mergedAt = text.indexOf("land-pr: merged - PR #7");
    assert.ok(realigned >= 0, text);
    assert.ok(mergedAt > realigned, `the re-align must come before the merge, not after it:\n${text}`);

    // THE MERGE IS ON THE BASE THE RECEIPT PROVED, never the one it replaced.
    assert.match(
      text,
      new RegExp(`the merge is on origin/main at ${moved.slice(0, 7)}, the base the receipt proved \\(${moved.slice(0, 7)}\\)`),
      `the merge must be on the proved base:\n${text}`,
    );
    assert.equal(box.calls().filter((line) => line.startsWith("pr merge")).length, 1, "one merge, and only after the second receipt");

    // THE RECEIPT ON DISK IS THE SECOND ONE: it names the moved base, and the test it ran there is the passing one.
    const receiptsDir = path.join(box.dir, "state", "landing-receipts");
    const docs = readdirSync(receiptsDir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(path.join(receiptsDir, f), "utf8")));
    assert.equal(docs.length, 1, "one receipt file, holding the last proof this landing took");
    assert.equal(docs[0].base_commit, moved, "the receipt names the base the tests ran on, not the one it replaced");
    assert.equal(docs[0].phase, "pre");
    assert.equal(docs[0].tests.length, 1);
    assert.equal(docs[0].tests[0].ok, true, "the test ran on the second base and passed");

    // AND MAIN CARRIES BOTH SIDES: the sibling commit is an ancestor, its file landed, and the branch's file did too.
    assert.ok(Number(git(box.work, ["rev-list", "--count", `${moved}..origin/main`])) > 0, "the merge sits on the moved base");
    assert.match(git(box.work, ["show", "origin/main:sibling-lane.txt"]), /sibling landing/);
    assert.match(git(box.work, ["show", "origin/main:lib/capability.js"]), /the one this landing carries/);
  } finally {
    box.done();
  }
});

// QUEUE ROW 1720: THE HEAD IS RE-ALIGNED WHERE IT LIVES. The landing run is in a tree of its own (`wtgui/<phrase>`), the
// pull request's branch is checked out in the turnover tree, and main moves DURING the receipt's proof - the measured
// case, which used to refuse with "the branch cannot be re-aligned from here" and cost a second run from that tree.
// Here the route is taken instead: the tree that holds the head is free, so the branch is re-aligned IN IT, the receipt
// is proved again on the moved base, and the landing finishes in one run - quoting the route it took.
test("a landing run in a tree of its own re-aligns the head in the tree that holds it, and finishes without a second run", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox({ state: "OPEN", mergeCommit: null }, { cutTree: true, preflightAdvance: true });
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    // THE FIXTURE IS THE DEFECT: the landing runs from a tree that is NOT on the pull request's branch.
    assert.notEqual(git(box.cut, ["symbolic-ref", "--short", "HEAD"]), "feature");
    const r = await box.runCut("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // THE ROUTE, QUOTED, WITH THE TREE IT TOOK: the run says it is not on the head and that the tree holding it was
    // taken - the sentence a reader needs to tell this landing from the one that stranded.
    assert.match(text, /land-pr: route head-tree - the tree that holds feature \(/);
    assert.ok(text.includes(slashPath(box.linked)), `the route must name the tree it wrote in:\n${text}`);
    assert.match(text, /by the head-tree route/);
    assert.doesNotMatch(text, /cannot be re-aligned from here/);

    // THE BASE REALLY MOVED, inside the window, and the receipt was proved again - on the base it moved to.
    const moved = readFileSync(path.join(box.dir, "preflight-base.txt"), "utf8").trim();
    assert.notEqual(moved, before, "the pre-flight's own test run did not advance main, so this case would prove nothing");
    const runOnce = [...text.matchAll(/the touched tests were run once, on the rebase of the branch onto origin\/main at ([0-9a-f]{7})/g)].map((m) => m[1]);
    assert.equal(runOnce.length, 2, `the receipt must be taken twice, once on each base:\n${text}`);
    assert.equal(runOnce[1], moved.slice(0, 7), "the second receipt proved the base the branch was re-aligned onto");
    assert.ok(text.indexOf(`origin/main moved from ${before.slice(0, 7)} to ${moved.slice(0, 7)}`) >= 0, text);

    // AND THE LANDING IS WHOLE: one merge, on the proved base, with the number, the tag and the render.
    assert.deepEqual(box.calls().filter((line) => line.startsWith("pr merge")), ["pr merge 7 --rebase --admin"]);
    assert.equal(JSON.parse(git(box.work, ["show", "origin/main:package.json"])).version, "1.1.0");
    const tagged = git(box.work, ["rev-parse", "v1.1.0^{commit}"]);
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}:package.json`])).version, "1.1.0");
    const check = await runTool(box.work, ["tools/changelog.mjs", "--check"]);
    assert.equal(check.status, 0, `${check.stdout}${check.stderr}`);
  } finally {
    box.done();
  }
});

// THE SAME MOVE IN A TREE THAT IS SOMEBODY'S (queue row 1720): the worktree holding the head carries a tracked change,
// so it is not free - and the branch is re-aligned BY REF instead, in a scratch tree of the landing's own, with
// `refs/heads/feature` pushed to the remote by lease. Nothing here writes the tree that owns the branch, and the
// scratch tree is gone when the run ends.
test("a head tree somebody is working in is not written: the branch is re-aligned by ref and the landing finishes", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox({ state: "OPEN", mergeCommit: null }, { cutTree: true, preflightAdvance: true });
  try {
    // THE HEAD TREE IS NOT FREE: one tracked change, somebody's own work in the tree that holds the branch.
    appendFileSync(path.join(box.linked, "lib", "capability.js"), "// the tree's own uncommitted line\n", "utf8");
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const r = await box.runCut("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // THE ROUTE IS BY REF, and it says why the tree that holds the head was passed over.
    assert.match(text, /land-pr: route by-ref - the tree that holds feature \(/);
    assert.match(text, /carries 1 tracked change, so it is not free/);
    assert.match(text, /re-aligned by REF in a scratch tree of the landing's own/);
    const wrote = /written in ([^,]+), and this tree is on/.exec(text);
    assert.ok(wrote, `the run must name the tree it wrote in:\n${text}`);

    // THE SCRATCH TREE DID NOT OUTLIVE THE RUN, and the branch it pushed is what the remote carries.
    assert.equal(existsSync(wrote[1].trim()), false, `the scratch tree ${wrote[1]} was left behind`);
    const moved = readFileSync(path.join(box.dir, "preflight-base.txt"), "utf8").trim();
    assert.notEqual(moved, before);
    const runOnce = [...text.matchAll(/the touched tests were run once, on the rebase of the branch onto origin\/main at ([0-9a-f]{7})/g)].map((m) => m[1]);
    assert.equal(runOnce.length, 2, `the receipt must be taken twice:\n${text}`);
    assert.equal(runOnce[1], moved.slice(0, 7));

    // AND THE LANDING IS WHOLE: one merge, the number at the merged tip, the tag, the render.
    assert.deepEqual(box.calls().filter((line) => line.startsWith("pr merge")), ["pr merge 7 --rebase --admin"]);
    assert.equal(JSON.parse(git(box.work, ["show", "origin/main:package.json"])).version, "1.1.0");
    const tagged = git(box.work, ["rev-parse", "v1.1.0^{commit}"]);
    assert.equal(JSON.parse(git(box.work, ["show", `${tagged}:package.json`])).version, "1.1.0");
    const check = await runTool(box.work, ["tools/changelog.mjs", "--check"]);
    assert.equal(check.status, 0, `${check.stdout}${check.stderr}`);
  } finally {
    box.done();
  }
});

// A BASE THAT DOES NOT MOVE IS THE SINGLE PASS IT ALWAYS WAS (queue row 1720): run from a tree of its own, with the head
// tree free, the landing still aligns once (the branch carries its own number), takes the tree that holds the head, and
// never re-aligns - no second receipt, one merge, and no scratch tree at all.
test("a base that does not move lands in one pass from a tree of its own, with one receipt and no second alignment", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox({ state: "OPEN", mergeCommit: null }, { cutTree: true });
  try {
    const r = await box.runCut("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 0, text);

    // THE ROUTE, ONCE, AND NO RE-ALIGN LINE AT ALL: a quiet base costs the read it always did.
    assert.equal([...text.matchAll(/land-pr: route /g)].length, 1, text);
    assert.match(text, /land-pr: route head-tree/);
    assert.doesNotMatch(text, /moved from [0-9a-f]{7} to [0-9a-f]{7} while the receipt was being proved/);
    assert.doesNotMatch(text, /the branch was re-aligned onto/);
    // A BRANCH THAT TOUCHES NO TEST FILE RUNS NONE: the receipt is taken once, and there is no second one to take.
    assert.equal([...text.matchAll(/the touched tests were run once/g)].length, 0, "this branch touches no test file");

    // AND THE LANDING IS WHOLE.
    assert.deepEqual(box.calls().filter((line) => line.startsWith("pr merge")), ["pr merge 7 --rebase --admin"]);
    assert.equal(JSON.parse(git(box.work, ["show", "origin/main:package.json"])).version, "1.1.0");
  } finally {
    box.done();
  }
});

// THE REFUSAL THAT HAS A WAY FORWARD (queue row 1720). A worker pushes to the branch in the window between the lander's
// read of the pull request and its alignment, so the aligner's force-with-lease is refused as stale. The measured
// refusal is kept word for word - and it now ends on the tree and the command that finish the landing, which is the
// whole of what the row asked for.
test("a re-align the remote refuses still stops, and the refusal names the tree and the command that finish it", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox({ state: "OPEN", mergeCommit: null }, { cutTree: true, headMovedBeforeAlign: true });
  try {
    const r = await box.runCut("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.notEqual(r.status, 0, text);

    // THE REFUSAL IS THE ONE THAT WAS ALREADY GOOD, and it names what went wrong.
    assert.match(text, /refused - this branch's package\.json version line and CHANGELOG\.md have to be taken from origin\/main/);
    assert.match(text, /the push to origin was refused/);
    // AND THE WAY FORWARD: the tree that holds the head, and the command to run there.
    assert.match(text, /land-pr: the next move is npm run land:pr -- 7 in /);
    assert.ok(text.includes(slashPath(box.linked)), `the next move must name the tree that holds the branch:\n${text}`);

    // NOTHING WAS MERGED and the branch is where the worker left it.
    assert.equal(box.calls().filter((line) => line.startsWith("pr merge")).length, 0, text);
    const worker = readFileSync(path.join(box.dir, "head-moved.txt"), "utf8").trim();
    assert.equal(git(box.work, ["ls-remote", "origin", "refs/heads/feature"]).split(/\s+/)[0], worker, "the branch is the worker's push, not the landing's");
  } finally {
    box.done();
  }
});

// THE OTHER HALF OF BUG #13: a base that will not hold still is a refusal, never a merge on a proof taken elsewhere.
// Every test run pushes another sibling commit, so each receipt is stale the moment it is taken; the lander re-aligns
// three times and then says so, with nothing merged and the pull request still OPEN.
test("a base that will not hold still refuses before the merge, and nothing is landed", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox({ state: "OPEN", mergeCommit: null }, { preflightAdvance: true, preflightAdvanceEveryTime: true });
  try {
    const before = git(box.work, ["rev-parse", "main"]);
    // THE ABORT ARM OF BUG 20 (queue rows 1626 and 1632): the primary carries a dirty tracked file AND a staged entry
    // while a landing that needs a quiet base refuses. Both must be exactly as this run found them afterwards - the
    // lander stages its own work in a tree of its own, and its exit hook puts the index back if anything moved.
    appendFileSync(path.join(box.work, "tools", "land.mjs"), "\n// another run's edit, left uncommitted in the primary checkout\n");
    appendFileSync(path.join(box.work, "CHANGELOG.md"), "\nthe staged entry an earlier lander left behind and never committed\n");
    git(box.work, ["add", "--", "CHANGELOG.md"]);
    const statusBefore = git(box.work, ["status", "--porcelain"]);
    const indexBefore = digest(path.join(box.work, ".git", "index"));
    const changelogBefore = digest(path.join(box.work, "CHANGELOG.md"));
    assert.match(statusBefore, /^M {2}CHANGELOG\.md$/m);
    assert.match(statusBefore, /^ M tools\/land\.mjs$/m);

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);
    // FOUR PRE-FLIGHTS: the first proof, three re-alignments, and the refusal on the fourth mismatch. A receipt whose
    // content is unchanged reuses its counts (that is the receipt's own rule), so the PROOF is counted by its head
    // line, not by a test process.
    const proofs = [...text.matchAll(/reads OPEN - the pre-flight runs/g)].length;
    assert.equal(proofs, 4, `three re-alignments and the refusal, so four pre-flights:\n${text}`);
    assert.match(text, /moved again while the receipt was being proved, after 3 re-alignments/);
    assert.match(text, /nothing was merged, and this landing needs a quiet base/);
    assert.equal(box.calls().filter((line) => line.startsWith("pr merge")).length, 0, "not one merge was attempted");
    assert.equal(git(box.work, ["rev-parse", "main"]), before, "the primary checkout never moved");
    assert.equal(JSON.parse(readFileSync(box.stateFile, "utf8")).view.state, "OPEN", "the pull request was never merged");

    // AND THE INDEX IS EXACTLY AS THIS RUN FOUND IT, which is the promise the two refused landings of 2026-12-30 did
    // not keep: the next landing cannot be blocked by this one.
    assert.equal(git(box.work, ["status", "--porcelain"]), statusBefore, "the primary's status is byte-for-byte what it was");
    assert.equal(digest(path.join(box.work, ".git", "index")), indexBefore, "the index was not re-written");
    assert.equal(digest(path.join(box.work, "CHANGELOG.md")), changelogBefore, "the staged file is untouched");
    assert.doesNotMatch(text, /put back to the bytes this run found/, "the guard found nothing to put back, because nothing moved it");
  } finally {
    box.done();
  }
});
// BUG #15 (queue row 1601): A RED PRE-FLIGHT IS AN UNCONDITIONAL REFUSAL. Measured on PR #1685 attempt 1 - row 1598's
// own landing - the base moved between the alignment's read and the receipt's rebase, the pre-flight went RED saying
// the branch no longer rebased cleanly, and the lander merged anyway: its pre-merge base re-read saw a quiet base,
// because the RECEIPT had already read the base the merge landed on. This is that window, made of real commits: main
// is at 1.0.1 when the lander aligns the branch onto it, and the stand-in host moves it to 1.0.2 while answering the
// pull request read that follows the alignment's push. The receipt then rebases the branch onto 1.0.2 and conflicts
// over package.json for real, which is the red the merge used to be taken on.
test("a base that moves between the alignment's read and the receipt's rebase refuses on the red pre-flight, with zero merge calls", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox({ state: "OPEN", mergeCommit: null }, { baseBumped: "1.0.1", advanceBaseOnAlign: { version: "1.0.2" } });
  try {
    const before = git(box.linked, ["rev-parse", "origin/main"]);
    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);

    // THE FIXTURE IS THE DEFECT, read from git: the base really moved after the alignment's read of it, and the branch
    // as the alignment left it really does not rebase onto the new base.
    const moved = readFileSync(path.join(box.dir, "aligned-base.txt"), "utf8").trim();
    assert.notEqual(moved, before, "the stand-in host did not move the base, so this case would prove nothing");
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), moved, "the base the receipt rebased onto is the moved one");
    assert.equal(JSON.parse(git(box.work, ["show", "origin/main:package.json"])).version, "1.0.2", "and the move is over the lander's own file");
    assert.deepEqual(conflictedPaths({ root: box.linked, base: "origin/main", tip: "feature" }).paths, ["package.json"], "the branch no longer rebases cleanly, over the file the lander writes");

    // THE RED IS THE RECEIPT'S OWN, measured on the branch the alignment left - not a flag this fixture set.
    assert.match(text, /the branch does not rebase cleanly onto origin\/main/, text);
    // AND IT REFUSES: the red is judged before the base is read again, so a quiet base cannot turn it into a merge.
    assert.match(text, /the pre-flight is RED on \d+ finding/, text);
    assert.match(text, /a red pre-flight is never merged on, whatever the base re-read then says/, text);
    assert.doesNotMatch(text, /land-pr: merged - PR #7/);
    assert.equal(box.calls().filter((line) => line.startsWith("pr merge")).length, 0, "not one merge was attempted on the red pre-flight");
    assert.equal(JSON.parse(readFileSync(box.stateFile, "utf8")).view.state, "OPEN", "the pull request was never merged");
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), moved, "and main carries nothing this landing wrote");
  } finally {
    box.done();
  }
});

// THE OTHER HALF OF BUG #15 (queue row 1601): THE RE-RUN REFUSED TO RE-ALIGN. Once the first run has aligned the
// branch, its two landing-owned files ARE the base's copies - the version line equals the base's and the branch's entry
// is gone from the file - so `takeover.needsAlign` reads false, and it stays false after the base moves again over
// CHANGELOG.md, which is what a sibling landing's render does. PR #1685 then needed a hand rebase onto main. Here the
// re-run derives the need to align from the branch and the base instead: the branch does not rebase cleanly over
// CHANGELOG.md and the copy it carries is one main itself carried, so it is aligned onto the moved base, proved there
// and landed - with the two runs sharing one merge call.
test("a re-run re-derives the need to align from the branch and the base, re-aligns onto the moved base and lands", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null },
    {
      baseRendered: "## v1.0.0 - 2026-12-29, 1 commit\n\n- feat: the first capability, so a release has something to name",
      advanceBaseOnAlign: { changelog: "## v1.0.1 - 2026-12-29, 1 commit\n\n- docs: the sibling landing's render" },
    },
  );
  try {
    // THE FIRST RUN: aligned onto the base as it stood, the base moved under it, and the red pre-flight refuses.
    const first = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const firstText = `${first.stdout || ""}${first.stderr || ""}`;
    assert.equal(first.status, 1, firstText);
    assert.match(firstText, /the pre-flight is RED on \d+ finding/, firstText);
    assert.equal(box.calls().filter((line) => line.startsWith("pr merge")).length, 0, "the first run refused on its red pre-flight");

    // THE SHAPE THE BUG IS ABOUT, measured on the branch and the base rather than assumed: the stored need to align is
    // false, while git says the branch does not rebase cleanly over a file whose copy main itself carried.
    const moved = readFileSync(path.join(box.dir, "aligned-base.txt"), "utf8").trim();
    const takeover = readTakeover({ root: box.linked, baseRef: "origin/main", tipRef: "feature", level: "minor", tags: [] });
    assert.equal(takeover.ok, true, takeover.why);
    assert.equal(takeover.needsAlign, false, "the branch's version line and entry are the base's, which is what made the re-run refuse");
    assert.deepEqual(conflictedPaths({ root: box.linked, base: "origin/main", tip: "feature" }).paths, ["CHANGELOG.md"]);
    const rederived = rederivedAlignNeed({ root: box.linked, base: "origin/main", tip: "feature" });
    assert.equal(rederived.need, true, rederived.why);

    // THE RE-RUN: the need to align is derived from the branch and the base, the branch is re-aligned onto the moved
    // base, the receipt is taken there, and the landing finishes.
    const second = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const secondText = `${second.stdout || ""}${second.stderr || ""}`;
    assert.equal(second.status, 0, secondText);
    assert.match(secondText, /land-pr: the branch no longer rebases cleanly onto origin\/main/, secondText);
    assert.match(secondText, /never read back from an earlier run's decision/, secondText);
    assert.match(secondText, /the branch's package\.json version line and CHANGELOG\.md are taken from origin\/main/, secondText);

    // ONE MERGE IN THE TWO RUNS TOGETHER, on the moved base, and the receipt on disk is the one proved there.
    assert.equal(box.calls().filter((line) => line.startsWith("pr merge")).length, 1, "one merge, and only in the re-run");
    assert.match(secondText, new RegExp(`the merge is on origin/main at ${moved.slice(0, 7)}`), secondText);
    const receiptsDir = path.join(box.dir, "state", "landing-receipts");
    const docs = readdirSync(receiptsDir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(path.join(receiptsDir, f), "utf8")));
    assert.equal(docs.length, 1, "one receipt file, holding the last proof this landing took");
    assert.equal(docs[0].ok, true, JSON.stringify(docs[0].reds));
    assert.equal(docs[0].base_commit, moved, "the receipt names the base the branch was re-aligned onto");
    assert.equal(docs[0].phase, "pre");

    // AND MAIN CARRIES THE BRANCH: the merge is there with the file the branch adds, and the release is rendered.
    assert.equal(JSON.parse(readFileSync(box.stateFile, "utf8")).view.state, "MERGED");
    assert.match(git(box.work, ["show", "origin/main:lib/capability.js"]), /the one this landing carries/);
    assert.equal(JSON.parse(git(box.work, ["show", "origin/main:package.json"])).version, "1.1.0");
    const check = await runTool(box.work, ["tools/changelog.mjs", "--check"]);
    assert.equal(check.status, 0, `${check.stdout}${check.stderr}`);
  } finally {
    box.done();
  }
});

// BUG 20, REQUIREMENT 2 (queue row 1632): THE FILE A CONFLICT REFUSAL NAMES, AND THE CHECKOUT IT READ IT IN. The row's
// second half is that the refusal itself has to be actionable - the shape that stopped PR #1705 refused over a path it
// never named, and the earlier instance refused with a count ("the primary checkout carries 1 tracked change"). These
// two fixtures are the two refusals a CHANGELOG conflict produces, and both name the file:
//
//   - the branch's own render against the base's render: the plan names the file and the tree its merge-tree read it
//     in, aligns the branch onto the base, and the pre-flight's rebase then stops on CHANGELOG.md - so the RED names
//     that file and the throwaway tree, not a commit sha alone;
//   - a conflict that includes a path the alignment does not rewrite: the plan itself refuses, naming every
//     conflicted path and the tree the merge-tree was read in.
test("a branch whose own CHANGELOG conflicts with the base refuses, naming the file and the tree the rebase read it in", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" },
    {
      branchRender: true,
      baseRendered: "## v1.0.0 - 2026-12-29, 1 commit\n\n- feat: the first capability, so a release has something to name",
      recomputeOnPush: { mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" },
    },
  );
  try {
    // THE FIXTURE IS THE BRANCH'S OWN CHANGELOG AGAINST THE BASE'S: the two copies of one file, and nothing else.
    const conflict = conflictedPaths({ root: box.linked, base: "origin/main", tip: "feature" });
    assert.equal(conflict.ok, true, conflict.why);
    assert.deepEqual(conflict.paths, ["CHANGELOG.md"], "the conflict is over the file the branch rendered, exactly as on the row");

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.equal(r.status, 1, text);

    // THE PLAN NAMES THE FILE AND THE TREE THE MERGE-TREE WAS READ IN, then goes ahead and aligns.
    assert.match(text, /reads CONFLICTING against main only over the files this landing writes \(CHANGELOG\.md\), read by git merge-tree in /, text);
    assert.ok(text.includes(`read by git merge-tree in ${slashPath(box.linked)}; the branch is aligned onto main first and merged after`), text);

    // AND THEN THE REFUSAL NAMES THE FILE TOO, which is the half the row is about: the pre-flight's rebase stopped on
    // CHANGELOG.md, and the red says so by path and by the tree it read instead of by a commit sha alone.
    assert.match(text, /refused - the pre-flight is RED on 1 finding \(the branch does not rebase cleanly onto origin\/main over CHANGELOG\.md/, text);
    assert.match(text, /The conflict is in CHANGELOG\.md as the throwaway rebase tree .* carries it/, text);
    assert.match(text, /rebase the branch and run this again/, text);

    // NOTHING WAS MERGED: the refusal is the pre-flight's, taken before the merge.
    assert.equal(box.calls().filter((line) => line.startsWith("pr merge")).length, 0, "a red pre-flight merges nothing");
  } finally {
    box.done();
  }
});

test("a conflict the alignment does not settle refuses, naming the file and the checkout it was read in", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await buildSandbox(
    { state: "OPEN", mergeCommit: null, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" },
    {
      branchRender: true,
      baseRendered: "## v1.0.0 - 2026-12-29, 1 commit\n\n- feat: the first capability, so a release has something to name",
      branchSide: { "tools/land.mjs": "\n// the branch's own line at the end of the renderer\n" },
      baseSide: { "tools/land.mjs": "\n// the sibling landing's line at the end of the renderer\n" },
    },
  );
  try {
    const before = git(box.work, ["rev-parse", "origin/main"]);
    const conflict = conflictedPaths({ root: box.linked, base: "origin/main", tip: "feature" });
    assert.equal(conflict.ok, true, conflict.why);
    assert.deepEqual([...conflict.paths].sort(), ["CHANGELOG.md", "tools/land.mjs"], "one landing-owned file and one the alignment does not rewrite");

    const r = await box.run("7", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    assert.notEqual(r.status, 0, text);

    // THE REFUSAL, AS ONE LINE A PERSON CAN ACT ON: the field it read, every conflicted path (CHANGELOG.md among
    // them), the tree that merge was read in, and which of those paths the alignment does not rewrite.
    assert.match(text, /refused - PR #7 is CONFLICTING against main \(mergeable CONFLICTING\)/, text);
    assert.match(text, /the conflict is over (CHANGELOG\.md, tools\/land\.mjs|tools\/land\.mjs, CHANGELOG\.md)/, text);
    assert.ok(text.includes(`read by git merge-tree in ${slashPath(box.linked)}`), text);
    assert.match(text, /tools\/land\.mjs is not a file the alignment rewrites, so this conflict is not one it settles/, text);

    // NOTHING WAS MERGED, PUSHED OR RENDERED: the refusal happens before the merge, which is what makes it safe.
    assert.equal(box.calls().filter((line) => line.startsWith("pr merge")).length, 0, "a refusal sends no merge");
    assert.equal(git(box.work, ["rev-parse", "origin/main"]), before, "the base did not move");
  } finally {
    box.done();
  }
});

test("--check judges the committed changelog, not a staged copy in the primary checkout", { timeout: TEST_TIMEOUT_MS }, async () => {
  const box = await sandbox();
  try {
    // THE COMMITTED FILE IS MADE CURRENT FIRST, with the repository's own renderer, so the only thing that could move
    // the answer is the staged entry the fixture adds next. `tools/land.mjs --check` compares the render against the
    // file ON DISK: before this change the second run answered "not current" over the reader's index, and on a MERGED
    // pull request that reads as an owed render - the refusal row 1632 is about.
    const rendered = await runTool(box.work, ["tools/changelog.mjs"]);
    assert.equal(rendered.status, 0, `${rendered.stdout}${rendered.stderr}`);
    git(box.work, ["add", "--", "CHANGELOG.md"]);
    git(box.work, ["-c", "user.name=the landing fixture", "-c", "user.email=fixture@invalid", "commit", "-q", "-m", "docs: render the changelog"]);
    git(box.work, ["push", "-q", "origin", "main"]);

    const line = (text) => (String(text).split("\n").find((at) => /land-pr: the changelog is (current|not current)/.test(at)) || "").trim();
    const clean = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const cleanLine = line(`${clean.stdout || ""}${clean.stderr || ""}`);
    assert.match(cleanLine, /land-pr: the changelog is current/, `${clean.stdout}${clean.stderr}`);

    appendFileSync(path.join(box.work, "CHANGELOG.md"), "\nthe staged entry an earlier lander left behind and never committed\n");
    git(box.work, ["add", "--", "CHANGELOG.md"]);
    const staged = git(box.work, ["status", "--porcelain"]);
    assert.match(staged, /^M {2}CHANGELOG\.md$/m, staged);
    const before = digest(path.join(box.work, "CHANGELOG.md"));

    const withStaged = await box.run("7", "--check", "--gh-script", path.join(box.dir, "fake-gh.mjs"));
    const stagedText = `${withStaged.stdout || ""}${withStaged.stderr || ""}`;
    assert.equal(withStaged.status, clean.status, stagedText);

    // THE VERDICT DID NOT MOVE, and the staged entry is named as the checkout's own - never as a reason.
    assert.equal(line(stagedText), cleanLine, `the staged entry changed the check's answer:\n${stagedText}`);
    assert.match(stagedText, /carries 1 tracked change this landing did not stage \(CHANGELOG\.md\)/, stagedText);

    // AND THE CHECKOUT WAS ONLY READ: same staged status, same bytes, and the judge's own worktree is gone.
    assert.equal(git(box.work, ["status", "--porcelain"]), staged, "the primary's index and status are what they were");
    assert.equal(digest(path.join(box.work, "CHANGELOG.md")), before, "the staged file is untouched");
    assert.doesNotMatch(git(box.work, ["worktree", "list"]), /wag-changelog-judge-/, "the judge's worktree is removed");
  } finally {
    box.done();
  }
});
});

// ---------- the version-tags gate: the merge base, not main's tip (row 1685) ----------
//
// A branch is cut from main; a parallel landing then moves a tag, or lands a version the branch does not carry,
// before this branch is read. Compared with main's TIP, that landing's tag reads as a finding THIS change added -
// measured twice on 2026-12-30 (v3.77.3 and v3.78.0), both times on a branch that had touched no tag. The gate now
// reads the MERGE BASE and main's post-base range: a release main gained after the cut is INHERITED, with the landing
// named, and fails nothing. What the branch itself did is still strict - a tag re-pointed onto its own commit, or a
// tag it deleted, fails and names the tag and the commit.

// The measured shape in a throwaway repository: main lands 1.1.0 after `work` is cut at 1.0.0, and `lane` holds the
// release's pre-landing copy with the tag on it (the state the parallel landing left while the other branch's run was
// live). `pending` is the branch's own 1.2.0, above main, so it is PENDING and not a finding of its own.
//
// THE CLOCK IS AN INPUT, NEVER THE WALL CLOCK (row 1872). `landed` and `lane` carry the SAME tree, the SAME parent and
// the SAME message on purpose - that is exactly what a rebase landing leaves behind, "the same tree on a new sha".
// Byte-identical commits are ONE commit, and the date is the only field that can tell the two apart: measured on an
// idle host, four runs in twelve put both `git commit`s inside one wall-clock second, git answered one sha for both,
// `git tag -f -a v1.1.0 lane` moved nothing, and the gate - correctly - read the tag as main's own and named nothing
// inherited. The case then failed as `0 !== 1` with no sentence, which is the receipt a landing refused on. On a warm,
// quiet host (the whole-file run, where this case is the last one) the fixture builds fast enough to collide; run
// alone it is cold and the two commits land seconds apart, which is why it passed alone and failed inside the file.
// Every commit here is stamped from FIXTURE_CLOCK a minute apart, so the two shas always differ and the fixture reads
// the same on every run and every host.
const FIXTURE_CLOCK = "2026-11-27T18:00:00Z";
function tagFixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-tagbase-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  git(dir, "init", "-q", "-b", "main");
  configureRepo(dir);
  const at = (minute) => new Date(Date.parse(FIXTURE_CLOCK) + minute * 60_000).toISOString();
  const write = (version) =>
    writeFileSync(path.join(dir, "package.json"), `{\n  "name": "tag-fixture",\n  "version": "${version}"\n}\n`, "utf8");
  const commit = (version, message, minute) => {
    write(version);
    git(dir, "add", "-A");
    git(dir, ["commit", "-q", "-m", message], { env: { GIT_AUTHOR_DATE: at(minute), GIT_COMMITTER_DATE: at(minute) } });
    return git(dir, "rev-parse", "HEAD");
  };
  const base = commit("1.0.0", "chore: 1.0.0 - the version this landing carries", 0);
  git(dir, "tag", "-a", "v1.0.0", base, "-m", "v1.0.0");
  git(dir, "checkout", "-q", "-b", "work");
  const pending = commit("1.2.0", "chore: 1.2.0 - the version this landing carries", 1);
  git(dir, "checkout", "-q", "main");
  const landed = commit("1.1.0", "chore: 1.1.0 - the version this landing carries", 2);
  git(dir, "tag", "-a", "v1.1.0", landed, "-m", "v1.1.0");
  git(dir, "checkout", "-q", "-b", "lane", base);
  const lane = commit("1.1.0", "chore: 1.1.0 - the version this landing carries", 3);
  return { dir, base, pending, landed, lane };
}

// THE FIXTURE'S OWN CONTRACT, PINNED (row 1872). Two commits that are one tree, one parent and one message are one
// commit unless their date separates them, and every case below rests on `landed` and `lane` being two shas. The dates
// are asserted against the fixture clock's own seconds, so a fixture that goes back to the wall clock fails here on
// every run and on every host, with a sentence - instead of leaving the INHERITED case to fail as `0 !== 1`.
test("the tag fixture is one tree at two shas, dated by its own clock (row 1872)", (t) => {
  const { dir, base, landed, lane } = tagFixture(t);
  assert.notEqual(lane, landed, "the lane's copy of the 1.1.0 landing is a different sha, or the tag move this file proves is a no-op");
  assert.equal(git(dir, "rev-parse", `${lane}^{tree}`), git(dir, "rev-parse", `${landed}^{tree}`), "and it carries the landing's own tree, which is what a rebase landing leaves");
  assert.equal(git(dir, "rev-parse", `${lane}^`), base, "the lane's copy is cut from the same base the landing was");
  assert.equal(git(dir, "rev-parse", `${landed}^`), base);
  assert.equal(git(dir, "show", "-s", "--format=%ct", lane) - git(dir, "show", "-s", "--format=%ct", landed), 60, "the fixture's clock dates the lane a minute after the landing, never the wall clock");
  assert.match(git(dir, "show", "-s", "--format=%aI", landed), /^2026-11-27T18:02:00/, "the date is the fixture clock's own minute, not the wall clock's second");
});

function gateRun(dir, args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools", "verify-version-tags.mjs"), ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, ...GIT_TEST_ENV },
    windowsHide: true,
    timeout: 120000,
  });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
}

test("a tag another landing moved after the cut reads INHERITED, named, and fails nothing", (t) => {
  const { dir, landed, lane } = tagFixture(t);
  // The lane's pre-landing copy, re-created with the landing's tree at a new sha: what a rebase landing produces.
  git(dir, "tag", "-f", "-a", "v1.1.0", lane, "-m", "v1.1.0");

  // THE MOVE IS PROVED BEFORE THE GATE IS ASKED (row 1872). If both 1.1.0 commits ever read one sha, this re-tag moves
  // nothing, the tag stays on main's own landing, and "nothing inherited" is the RIGHT answer - the case, not the gate,
  // would be wrong. Said here, with the sha, so the failure names the premise instead of arriving as `0 !== 1`.
  assert.equal(git(dir, "rev-parse", "v1.1.0^{commit}"), lane, "the tag names the lane's sha after the move");
  assert.notEqual(lane, landed, "the lane's sha is not the landing's, so the tag really moved");
  assert.equal(git(dir, "rev-parse", `${lane}^{tree}`), git(dir, "rev-parse", `${landed}^{tree}`), "and it is the landing's own tree at a new sha");

  const r = gateRun(dir, ["--ref", "work", "--main", "main", "--offline", "--json"]);
  assert.equal(r.code, 0, `${r.out}${r.err}`);
  const out = JSON.parse(r.out);
  assert.deepEqual(out.findings, [], "another landing's tag move is not this change's finding");
  assert.equal(out.inherited.length, 1, JSON.stringify(out.inherited));
  assert.equal(out.inherited[0].version, "1.1.0");
  assert.equal(out.inherited[0].inherited.reason, "version-landed-after-base");
  assert.equal(out.inherited[0].inherited.landing.sha, landed, "the landing that released the number is named");
  assert.equal(out.mergeBase.commit, git(dir, "merge-base", "work", "main"), "the base that was compared is the merge base");

  const human = gateRun(dir, ["--ref", "work", "--main", "main", "--offline"]);
  assert.equal(human.code, 0, `${human.out}${human.err}`);
  assert.match(human.out, new RegExp(`inherited\\s+v1\\.1\\.0 names ${lane.slice(0, 10)}`), human.out);
  assert.match(human.out, new RegExp(`landed on main at ${landed.slice(0, 10)} \\(chore: 1\\.1\\.0`), human.out);
  assert.match(human.out, /INHERITED from that landing, not this change's finding/);
  assert.doesNotMatch(human.out, /off-main\s+v1\.1\.0/, "the shape that refused row 1685's landings");
  assert.match(human.out, /PASS/, human.out);

  // The move completed: the tag is on the landing, main's own commit, and the same release is still not a finding.
  git(dir, "tag", "-f", "-a", "v1.1.0", landed, "-m", "v1.1.0");
  const moved = gateRun(dir, ["--ref", "work", "--main", "main", "--offline", "--json"]);
  assert.equal(moved.code, 0, `${moved.out}${moved.err}`);
  const after = JSON.parse(moved.out);
  assert.deepEqual(after.findings, []);
  assert.equal(after.inheritedHeld.filter((h) => h.version === "1.1.0").length, 1, JSON.stringify(after.inheritedHeld));
});

test("a scratch branch that re-points a tag still reads exactly one new finding, naming tag and commit", (t) => {
  const { dir, base, pending } = tagFixture(t);
  git(dir, "checkout", "-q", "work");
  git(dir, "tag", "-f", "-a", "v1.0.0", pending, "-m", "v1.0.0");

  const r = gateRun(dir, ["--ref", "work", "--main", "main", "--offline", "--json"]);
  assert.equal(r.code, 1, `${r.out}${r.err}`);
  const out = JSON.parse(r.out);
  assert.equal(out.findings.length, 1, JSON.stringify(out.findings));
  assert.equal(out.findings[0].kind, "wrong-commit");
  assert.equal(out.findings[0].version, "1.0.0");
  assert.deepEqual(out.inherited, [], "a tag on this branch's own commit is not inherited");
  assert.match(
    out.findings[0].message,
    new RegExp(`v1\\.0\\.0 points at ${pending.slice(0, 10)} on this checkout, but 1\\.0\\.0 first appeared at ${base.slice(0, 10)}`),
    out.findings[0].message,
  );

  // A deletion is the same refusal: the number is in the branch's walk and no tag names it.
  git(dir, "tag", "-d", "v1.0.0");
  const deleted = gateRun(dir, ["--ref", "work", "--main", "main", "--offline", "--json"]);
  assert.equal(deleted.code, 1, `${deleted.out}${deleted.err}`);
  const gone = JSON.parse(deleted.out);
  assert.equal(gone.findings.length, 1, JSON.stringify(gone.findings));
  assert.equal(gone.findings[0].kind, "missing");
  assert.equal(gone.findings[0].version, "1.0.0");
});

test("a clean main checkout is the control: no inherited entry, the same strict reading", (t) => {
  const { dir, landed } = tagFixture(t);
  git(dir, "tag", "-f", "-a", "v1.1.0", landed, "-m", "v1.1.0");
  git(dir, "checkout", "-q", "main");

  const r = gateRun(dir, ["--ref", "main", "--main", "main", "--offline", "--json"]);
  assert.equal(r.code, 0, `${r.out}${r.err}`);
  const out = JSON.parse(r.out);
  assert.deepEqual(out.findings, []);
  assert.deepEqual(out.inherited, [], "main's tip is its own merge base, so nothing is inherited there");
  assert.deepEqual(out.inheritedHeld, []);
});

test("inheritedLanding reads the post-base range and nothing wider", () => {
  const base = "a".repeat(40);
  const landed = "b".repeat(40);
  const branch = "c".repeat(40);
  const ctx = {
    mergeBase: base,
    postBase: new Set([landed]),
    gained: new Map([["1.1.0", { sha: landed, subject: "chore: 1.1.0" }]]),
    subjects: new Map([[landed, "chore: 1.1.0"]]),
    refVersions: new Set(["1.0.0"]),
  };
  assert.equal(inheritedLanding({ version: "1.1.0", tagCommit: branch }, ctx).reason, "version-landed-after-base");
  assert.equal(inheritedLanding({ version: "1.1.0", tagCommit: landed }, ctx).reason, "tag-commit-after-base");
  assert.equal(inheritedLanding({ version: "1.0.0", tagCommit: branch }, ctx), null, "a number this ref carries is strict");
  assert.equal(inheritedLanding({ version: "1.2.0", tagCommit: branch }, ctx), null, "a number main never gained is strict");
  assert.equal(inheritedLanding({ version: "1.1.0", tagCommit: branch }, { ...ctx, mergeBase: null }), null, "no base, nothing inherited");
});

// ---------- the mergeable read and its retry (queue row 1737), with no repository at all ----------
//
// The truth table for "may the landing act on this answer". The row that matters is CONFLICTING just after this run's
// own push: it is not a verdict, because GitHub serves the pre-push answer until it recomputes, and a read that treats
// it as a verdict refuses a branch that is clean. `headSha` is the commit this run pushed - null when it pushed none.
test("mergeAnswerFinal: only an answer that names the head this run pushed, and is a verdict, ends the wait (row 1737)", () => {
  const ours = "a".repeat(40);
  const theirs = "b".repeat(40);
  const at = (mergeable, mergeStateStatus, head = ours) => ({ headCommit: head, mergeable, mergeStateStatus });
  assert.equal(mergeAnswerFinal(at("MERGEABLE", "CLEAN"), ours), true);
  assert.equal(mergeAnswerFinal(at("MERGEABLE", "BLOCKED"), ours), true, "branch protection is what the merge's --admin takes");
  assert.equal(mergeAnswerFinal(at("MERGEABLE", "BEHIND"), ours), true, "a base that moved is the merge's own business");
  assert.equal(mergeAnswerFinal(at("CONFLICTING", "DIRTY"), ours), false, "a conflict inside the window after our own write is UNKNOWN, not a no");
  assert.equal(mergeAnswerFinal(at("MERGEABLE", "DIRTY"), ours), false, "DIRTY is the same field's conflict word");
  assert.equal(mergeAnswerFinal(at("CONFLICTING", "DIRTY"), theirs), false, "a conflict naming the head the push replaced is the answer that refuses a clean branch");
  assert.equal(mergeAnswerFinal(at("MERGEABLE", "CLEAN"), theirs), true, "a mergeable answer is acted on as it always was; the merge itself is the backstop, and waiting on a stand-in that did not refresh its head would be the same defect in mirror image");
  assert.equal(mergeAnswerFinal(at("UNKNOWN", "UNKNOWN"), ours), false, "GitHub has not computed it yet");
  assert.equal(mergeAnswerFinal(at("MERGEABLE", "UNKNOWN"), ours), false);
  assert.equal(mergeAnswerFinal(at("CONFLICTING", "DIRTY"), null), true, "no head write this run: the read is what it is, and it never waits");
});

test("settleMergeRead re-reads on the named 2 s, 4 s, 8 s backoff, records every answer and its head, and settles", () => {
  const ours = "a".repeat(40);
  const theirs = "b".repeat(40);
  const run = (answers, headSha = ours) => {
    let clock = 0;
    const sleeps = [];
    let reads = 0;
    const gh = () => {
      const [mergeable, mergeStateStatus, head] = answers[Math.min(reads, answers.length - 1)];
      reads += 1;
      return JSON.stringify({
        number: 7,
        state: "OPEN",
        mergeable,
        mergeStateStatus,
        headRefOid: head,
        headRefName: "feature",
        baseRefName: "main",
        mergeCommit: null,
        title: "t",
      });
    };
    const settle = settleMergeRead({
      gh,
      pr: { number: 7 },
      headSha,
      sleep: (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      now: () => clock,
    });
    return { settle, sleeps, reads };
  };

  // 1. THE ROW'S OWN CASE: two answers for the head the push replaced, then the verdict for the pushed one.
  const stale = run([
    ["CONFLICTING", "DIRTY", theirs],
    ["CONFLICTING", "DIRTY", theirs],
    ["MERGEABLE", "CLEAN", ours],
  ]);
  assert.equal(stale.reads, 3);
  assert.deepEqual(stale.sleeps, [2000, 4000], "the waits are the named backoff, in order");
  assert.equal(stale.settle.final, true);
  assert.equal(stale.settle.waited, true);
  assert.equal(stale.settle.waitedMs, 6000);
  assert.deepEqual(
    stale.settle.polls.map((p) => [p.at, p.mergeable, p.sha]),
    [
      [0, "CONFLICTING", theirs],
      [2000, "CONFLICTING", theirs],
      [6000, "MERGEABLE", ours],
    ],
    "every poll keeps the answer AND the head it described",
  );

  // 2. A CONFLICTING ANSWER FOR OUR OWN HEAD IS STILL NOT A VERDICT INSIDE THE WINDOW: the whole budget is spent, then
  //    what is still there is the settled answer - which is what a refusal is allowed to be built on.
  const real = run([["CONFLICTING", "DIRTY", ours]]);
  assert.deepEqual(real.sleeps, [2000, 4000, 8000], "the ceiling is the whole named backoff");
  assert.equal(real.reads, 4, "one read plus one per wait");
  assert.equal(real.settle.settled, true, "the wait is over because the named budget was spent");
  assert.equal(real.settle.final, false, "and the answer it ended on may NOT be acted on: it is a conflict, and the plan refuses it");
  assert.equal(real.settle.waitedMs, 14_000);
  assert.match(settleSentence(real.settle), /^after this run pushed aaaaaaa it re-read GitHub's mergeable field 4 times over 14\.0s \(backoff 2s, 4s, 8s\): 0\.0s CONFLICTING \(mergeStateStatus DIRTY\) for head aaaaaaa, 2\.0s .* 14\.0s CONFLICTING \(mergeStateStatus DIRTY\) for head aaaaaaa$/);
  assert.equal(settleLine(real.settle), null, "a refusal is not a success line");

  // 3. THE SUCCESS LINE SAYS WHAT IT WAITED, with the count, the answer, the head and the elapsed time.
  const line = settleLine(stale.settle);
  assert.match(line, /^land-pr: GitHub's mergeable settled to MERGEABLE for head aaaaaaa on re-read 3 of 3 after 6\.0s: /);
  assert.match(line, /0\.0s CONFLICTING \(mergeStateStatus DIRTY\) for head bbbbbbb, 2\.0s CONFLICTING \(mergeStateStatus DIRTY\) for head bbbbbbb, 6\.0s MERGEABLE( \(mergeStateStatus [A-Z]+\))? for head aaaaaaa$/);

  // 4. A WAIT THAT NEVER SETTLES IS BOUNDED: UNKNOWN for ever still ends on the ceiling, and the sentence says so.
  const never = run([["UNKNOWN", "UNKNOWN", ours]]);
  assert.equal(never.reads, 4);
  assert.equal(never.settle.waitedMs, 14_000);
  assert.match(settleSentence(never.settle), /4 times over 14\.0s \(backoff 2s, 4s, 8s\): .*UNKNOWN( \(mergeStateStatus UNKNOWN\))? for head aaaaaaa$/);

  // 5. NO HEAD WRITE THIS RUN: one read, no sleep, and the refusal says by name that it did not wait.
  const unwritten = run([["CONFLICTING", "DIRTY", theirs]], null);
  assert.equal(unwritten.reads, 1);
  assert.deepEqual(unwritten.sleeps, []);
  assert.equal(unwritten.settle.wroteHead, false);
  assert.equal(unwritten.settle.final, true);
  assert.equal(
    settleSentence(unwritten.settle),
    "that answer was read once, with no waiting: this run pushed no head, so a CONFLICTING answer served before GitHub recomputed cannot be told from a real conflict",
  );

  // 6. A FIRST READ THAT ALREADY AGREES POLLS NOTHING AND PRINTS NO LINE.
  const atOnce = run([["MERGEABLE", "CLEAN", ours]]);
  assert.equal(atOnce.reads, 1);
  assert.deepEqual(atOnce.sleeps, []);
  assert.equal(settleLine(atOnce.settle), null);
});
