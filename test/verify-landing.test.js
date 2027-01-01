// THE RECEIPT, PINNED WHERE IT DECIDES (queue row 1576).
//
// Two halves, the same split test/land-pr.test.js and test/land-pr-repo.test.js take. The DECISIONS are pure -
// `fileVerdict`, `parseTestCounts`, `landingVerdict`, `namedPr`, `doneReceiptRefusal`, `testKey`/`reusableTests` - and
// are pinned here without a repository, without a network and without a panel. The REPOSITORY half builds a real
// origin, a real branch and a real merge, and runs tools/verify-landing.mjs against it, because the claims this row is
// about are claims a diff summary cannot answer: a blob on main, a test run at main content, a receipt file the queue
// reads.
//
// THE COST MODEL IS THE POINT OF THE SECOND HALF. The touched tests run ONCE, before the merge, on a throwaway rebase
// of the branch onto origin/main; the post-merge proof is cheap git reads and REUSES those counts; the tests run again
// only when the merge does not carry the tested tree. Case 11 below counts the runs on both sides of one landing.
//
// The four shapes the row names, in the order they appear below:
//   1. a planted red - one touched test that fails at main content - is a RED receipt and exit 1, and the queue's done
//      is REFUSED with the command to run;
//   2. a clean landing is a GREEN receipt and exit 0, and the done is allowed;
//   3. a row that names no pull request closes untouched;
//   4. a receipt whose merge commit does not carry a touched blob is RED even though its test passes.
//
// Plus the runtime promises: a PR that touches NO test file cuts no worktree and starts no process, and a repeated
// check of the same content starts none either.
//
// THE COST THIS FILE PAYS, AND WHY A SILENT RUN IS NOT A HANG (queue row 1840).
//
// 39 tests, about 1,030 child processes, and most of them are the verifier's own git reads - the subject under test,
// so the fixture cannot make them cheaper. One git.exe costs 100 to 420 ms to start on this host (`git --version` alone
// measures 174 ms), which is 5 to 6 minutes for the file and three times that beside another suite already running.
// Nothing here blocks: every exec has its matching return, the longest single call measured 3.7 s, and the file exits 0
// with 39 pass given the time.
//
// SO SILENCE IS NOT A HANG, and a 20 minute cut is not evidence of one: node's test reporter writes nothing at all
// until the file's process ends, so a slow run and a dead one read identically from outside, and tests within one file
// run one at a time however the runner is asked (measured with --test-concurrency=4: 324 s to 298 s, no more). The
// measurement, the probe and one full-suite run: docs/reports/verify-landing-file-cost-2027-01-01.html.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { LANDING_OWNED_PATHS, doneReceiptRefusal, landingOwnedWhy, namedPr, readReceipt, readReceipts } from "../lib/landing-receipt.js";
import { LANDING_OWNED_DELTA } from "../tools/land-pr.mjs";
import {
  PR_JSON_FIELDS,
  USAGE,
  comparandFor,
  fileVerdict,
  isTestFile,
  judgeReports,
  landingReceiptStep,
  landingVerdict,
  linkDependencies,
  normalisePr,
  parseTestCounts,
  receiptLines,
  reusableTests,
  runTestFile,
  runnerPlan,
  testFileMatch,
  testKey,
  unlinkDependencies,
  verifyLanding,
} from "../tools/verify-landing.mjs";
import { ROOT, configureRepo, git } from "../tools/panel-testkit.mjs";

const PR_NUMBER = 4242;

// ---------- the pure half ----------

test("a blob verdict is sha equality, and absence is a value on both sides", () => {
  assert.equal(fileVerdict({ path: "a.js", tip: "1111111", main: "1111111" }).ok, true);
  assert.equal(fileVerdict({ path: "a.js", tip: "1111111", main: "2222222" }).ok, false);
  assert.equal(fileVerdict({ path: "gone.js", tip: null, main: null }).ok, true, "a file the change deleted is proved by both sides lacking it");
  assert.equal(fileVerdict({ path: "gone.js", tip: null, main: "2222222" }).ok, false, "main still carrying a file the change deleted is red");
  // THE RIGHT-HAND FIELD IS THE MERGE COMMIT'S BLOB, and its name says so (queue row 1573). It used to be called `main`,
  // which is how a receipt comparing the merge commit was read as comparing the moving origin/main tip.
  const verdict = fileVerdict({ path: "lib/a.js", tip: "1".repeat(40), main: "2".repeat(40) });
  assert.equal(verdict.merge, "2".repeat(40));
  assert.equal("main" in verdict, false);
});

test("the comparand is a commit that CARRIES the pull request's content, and a clean worktree of main is not one", () => {
  // THE PRE-FLIGHT'S REBASE WINS when this run made one.
  assert.deepEqual(
    comparandFor({ testedSha: "a".repeat(40), previous: { tested_sha: "b".repeat(40), tested_from: "clean worktree of main" }, tip: "c".repeat(40) }),
    { sha: "a".repeat(40), from: "the pre-flight rebase this run made" },
  );
  // AN EARLIER RECEIPT'S TESTED SHA IS USED ONLY WHEN IT TESTED A REBASE.
  assert.equal(comparandFor({ previous: { tested_sha: "b".repeat(40), tested_from: "throwaway rebase onto origin/main" }, tip: "c".repeat(40) }).sha, "b".repeat(40));
  // PR #1669's RE-RUN, THE CASE THAT WAS MEASURED: its first post run had no pre-flight, so its `tested_sha` was a CLEAN
  // WORKTREE OF MAIN - main's content, not the branch's. Read back as the comparand it reddened
  // tools/report-landing-version.mjs, which the branch tip carries byte for byte as the merge does.
  const stale = comparandFor({ previous: { tested_sha: "b".repeat(40), tested_from: "clean worktree of main" }, tip: "c".repeat(40) });
  assert.equal(stale.sha, "c".repeat(40), "the stale sha is not a comparand - the branch tip is");
  assert.equal(stale.from, "the branch tip");
  assert.deepEqual(comparandFor({}), { sha: null, from: null }, "nothing to compare with is answered as nothing, never as a guess");
});

test("a path the landing writes itself is EXCLUDED by name, never red and never counted identical", () => {
  const owned = fileVerdict({ path: "CHANGELOG.md", tip: "2e3913d", main: "f796ee2", excluded: "the lander renders it" });
  assert.equal(owned.ok, null, "neither proved nor red");
  assert.equal(owned.excluded, "the lander renders it", "the reason rides the verdict, so the receipt can print it");
  assert.equal(owned.tip, "2e3913d", "the blob the tested commit carried is still recorded");
  assert.equal(owned.merge, "f796ee2", "and so is the blob the merge commit carries - a reader can go and look");

  const merged = { number: 9, state: "MERGED", merged: true, mergeCommit: "a".repeat(40) };
  const green = landingVerdict({ pr: merged, files: [owned], tests: [] });
  assert.equal(green.ok, true, "a differing CHANGELOG.md is what the lander rewrites, not content it dropped");
  assert.deepEqual(green.reds, []);
  assert.equal(green.counts.files_ok, 0, "an excluded path is NOT proved");
  assert.equal(green.counts.files_excluded, 1, "and the count says how many were left out of the claim");

  // THE HALF THAT MUST STAY RED: a file that is content, not a render, still reddens - and the sentence names the merge
  // commit, the blob the tested commit carried and that commit, so no reader can mistake it for a moving main.
  const dropped = fileVerdict({ path: "lib/a.js", tip: "1".repeat(40), main: "2".repeat(40) });
  const red = landingVerdict({ pr: merged, files: [owned, dropped], tests: [], comparand: "c".repeat(40) });
  assert.equal(red.ok, false);
  assert.equal(red.reds.length, 1, "exactly the one file that genuinely differs");
  assert.equal(red.reds[0].path, "lib/a.js");
  assert.match(red.reds[0].message, /lib\/a\.js is blob 2222222 at the merge commit aaaaaaa, not the blob 1111111 the tested commit ccccccc carries/);
  assert.equal(red.counts.files_ok, 0);
  assert.equal(red.counts.files_excluded, 1);

  // THE LIST IS ONE SPELLING, READ BY BOTH GATES: the lander's own tree proof and the receipt cannot disagree about
  // which paths are the landing's own (queue row 1573).
  assert.deepEqual(LANDING_OWNED_PATHS.map((one) => one.path), LANDING_OWNED_DELTA);
  assert.match(landingOwnedWhy("CHANGELOG.md"), /renders the changelog/);
  assert.equal(landingOwnedWhy("lib/a.js"), null, "a path that is not the landing's own is content the receipt compares");
});

test("the counts are read from TAP and from the spec reporter, and a number the output lacks is null", () => {
  const tap = parseTestCounts("# tests 7\n# pass 6\n# fail 1\n");
  assert.deepEqual([tap.tests, tap.pass, tap.fail], [7, 6, 1]);
  const spec = parseTestCounts("\u2139 tests 3\n\u2139 pass 3\n\u2139 fail 0\n");
  assert.deepEqual([spec.tests, spec.pass, spec.fail], [3, 3, 0]);
  const none = parseTestCounts("no summary here");
  assert.deepEqual([none.tests, none.pass, none.fail], [null, null, null]);
});

test("the post-merge verdict is red for every part of a landing, and names the file or the test", () => {
  const merged = { number: 1, state: "MERGED", merged: true, mergeCommit: "a".repeat(40), files: [] };
  assert.equal(landingVerdict({ pr: merged, files: [], tests: [] }).ok, true);

  const open = landingVerdict({ pr: { number: 1, state: "OPEN", merged: false }, files: [], tests: [] });
  assert.equal(open.ok, false);
  assert.match(open.reds[0].message, /reads OPEN, not MERGED/);

  const blobby = landingVerdict({ pr: merged, files: [fileVerdict({ path: "lib/a.js", tip: "1".repeat(40), main: "2".repeat(40) })], tests: [] });
  assert.equal(blobby.ok, false);
  assert.equal(blobby.reds[0].kind, "blob");
  assert.match(blobby.reds[0].message, /lib\/a\.js is blob 2222222 at the merge commit aaaaaaa, not the blob 1111111 the tested commit carries/);

  const redTest = landingVerdict({ pr: merged, files: [], tests: [{ path: "test/x.test.js", ok: false, ran: true, pass: 5, fail: 1 }] });
  assert.equal(redTest.ok, false);
  assert.match(redTest.reds[0].message, /test\/x\.test\.js FAILS \(5 pass, 1 fail\)/);

  const report = landingVerdict({
    pr: merged,
    files: [],
    tests: [],
    reports: { judged: true, ok: false, pages: ["docs/reports/a.html"], findings: [{ path: "docs/reports/a.html", message: "docs/reports/a.html claims 3.1.0, but the version it landed as is 3.2.0" }] },
  });
  assert.equal(report.ok, false);
  assert.equal(report.reds[0].kind, "report");
  assert.match(report.reds[0].message, /claims 3\.1\.0/);
});

test("the pre-flight verdict has no merge to read, and is still red for a failing test", () => {
  const pre = landingVerdict({ pr: { number: 1, state: "OPEN", merged: false }, files: [], tests: [], phase: "pre" });
  assert.equal(pre.ok, true, "an unmerged PR is the normal pre-flight state");
  const red = landingVerdict({ pr: null, files: [], tests: [{ path: "test/x.test.js", ok: false, ran: true, pass: 0, fail: 1 }], phase: "pre" });
  assert.equal(red.ok, false);
  assert.equal(red.reds.length, 1, "only the test is red in a pre-flight");
  assert.match(red.reds[0].message, /test\/x\.test\.js FAILS/);
});

test("a row names the PR it LANDED in two shapes, and neither a bare row number nor a number quoted in prose is one", () => {
  assert.deepEqual(namedPr({ reviewPr: "owner/repo#77" }), { pr: 77, from: "reviewPr", ref: "owner/repo#77", repo: "owner/repo" });
  assert.equal(namedPr({ selfLanded: { pr: 78, state: "MERGED" } }).pr, 78);
  assert.equal(namedPr({ selfLanded: { pr: 78, state: "MERGED", repo: "owner/repo" } }).repo, "owner/repo");
  // THE DEFECT THIS RULE ENDS (queue row 1735): a PR number quoted in the row's prose is NOT the row's own landing.
  // Row 1718's detail cites PR #37 - an open run-branch PR - as the evidence of a defect, and the gate refused its done
  // for a missing receipt for #37 while its own PR 86 was MERGED and green.
  assert.equal(namedPr({ detail: "LANDED: PR #79 MERGED at version 3.4.0" }), null, "a PR quoted in the detail is not the row's own landing");
  assert.equal(namedPr({ reason: "behind row #1576 and #1580" }), null, "a bare hash on this board is a queue row, not a PR");
  assert.equal(namedPr({ title: "no pull request here" }), null);
});

test("the done needs a green POST-merge receipt, a pre-flight alone is not enough, and the reader is never blocked", () => {
  // THE ROW RECORDS THE PR IT LANDED (queue row 1735): the gate keys on `selfLanded`/`reviewPr`/a receipt stamped
  // with the row's id, never on a `PR #n` quoted in the prose - a brief quotes PRs for evidence as often as for its own
  // landing, and row 1718 was refused for a missing receipt for the #37 its detail cited as a defect.
  const row = { id: 1576, title: "LANDING: build the verifier", detail: "PR #4242 MERGED at 3.52.0", selfLanded: { pr: 4242, state: "MERGED" } };
  assert.equal(doneReceiptRefusal({ row, by: "reader", receipts: [] }), null, "a person closing their own board is not a claim about a test run");

  const noPr = doneReceiptRefusal({ row: { id: 9, title: "research: read the reaper", reason: "answered, nothing to land" }, by: "assistant-3", receipts: [] });
  assert.equal(noPr, null, "a research row that lands nothing closes normally");

  const absent = doneReceiptRefusal({ row, by: "assistant-3", receipts: [] });
  assert.equal(absent.ok, false);
  assert.match(absent.error, /names PR #4242/);
  assert.match(absent.error, /no landing receipt/);
  assert.match(absent.error, /npm run verify:landing -- 4242/, "the refusal carries the exact command");

  const red = doneReceiptRefusal({
    row,
    by: "assistant-3",
    receipts: [{ pr: 4242, ok: false, merge_commit: "a".repeat(40), reds: [{ kind: "test", path: "test/x.test.js", message: "test/x.test.js FAILS (5 pass, 1 fail)" }] }],
  });
  assert.equal(red.ok, false);
  assert.match(red.error, /its landing receipt is RED/);
  assert.match(red.error, /test\/x\.test\.js FAILS/);
  assert.match(red.error, /npm run verify:landing -- 4242/);

  const preOnly = doneReceiptRefusal({ row, by: "assistant-3", receipts: [{ pr: 4242, phase: "pre", ok: true, tested_sha: "b".repeat(40), merge_commit: null, tests: [{ path: "test/x.test.js", ok: true }] }] });
  assert.equal(preOnly.ok, false, "a green pre-flight is the content proved, not the landing");
  assert.match(preOnly.error, /PRE-MERGE run only/);
  assert.match(preOnly.error, /npm run verify:landing -- 4242/);

  assert.equal(doneReceiptRefusal({ row, by: "assistant-3", receipts: [{ pr: 4242, phase: "post", ok: true, merge_commit: "a".repeat(40), reds: [] }] }), null, "a green post-merge receipt lets the done through");
  // A row whose prose never says PR, but whose id was stamped on a receipt, is still judged: the receipt is the claim.
  const stamped = doneReceiptRefusal({ row: { id: 12, title: "landing work" }, by: "assistant-3", receipts: [{ pr: 91, row: 12, ok: false, reds: [{ message: "lib/a.js is not on main" }] }] });
  assert.equal(stamped.ok, false);
  assert.match(stamped.error, /PR #91/);
});

test("a repeated check of the same content is free: the key follows the base, the tested tree and the test blobs", () => {
  const blobs = { "test/a.test.js": "1".repeat(40) };
  const tree = "2".repeat(40);
  const base = "3".repeat(40);
  assert.equal(testKey({ baseCommit: base, testedTree: tree, blobs }), testKey({ baseCommit: base, testedTree: tree, blobs }), "the same content is the same key");
  assert.notEqual(testKey({ baseCommit: base, testedTree: tree, blobs }), testKey({ baseCommit: "4".repeat(40), testedTree: tree, blobs }));

  const green = { tested_tree: tree, tests: [{ path: "test/a.test.js", ok: true, pass: 1, fail: 0 }], test_blobs: blobs };
  assert.deepEqual(reusableTests({ previous: green, blobs, testedTree: tree }), green.tests, "the same blobs and tree reuse the counts");
  assert.equal(reusableTests({ previous: green, blobs, testedTree: "5".repeat(40) }), null, "a different tree is a different content");
  assert.equal(reusableTests({ previous: green, blobs: { "test/a.test.js": "6".repeat(40) }, testedTree: tree }), null, "a different test blob is a different test");
  assert.equal(reusableTests({ previous: { ...green, tests: [{ path: "test/a.test.js", ok: false }] }, blobs, testedTree: tree }), null, "a red run is never reused");
  assert.equal(reusableTests({ previous: null, blobs, testedTree: tree }), null);
});

// ---------- what counts as a test, and what runs it (queue row 1577) ----------

test("the matcher names each convention, and the runner it will use", () => {
  // EVERY SHAPE the matcher must see, each with the sentence the receipt prints beside it and the runner it chose.
  // The two that were missing and made a landed PR read "the PR touched no test file" (row 1577): a .test.ts file in
  // CITDEV/sales-territory-poc and a test-*.mjs script in the same repository that is not a *.test.mjs.
  const cases = [
    ["sales-territory-POC-stage-1/artifacts/territory-planner/src/lib/google-keys-view.test.ts", /^the \.test\.ts suffix$/, "node --test"],
    ["apps/x/src/Settings.test.tsx", /^the \.test\.tsx suffix$/, null],
    ["test/e2e/a.spec.mjs", /^the \.spec\.mjs suffix$/, "node --test"],
    ["tools/s504-exit-fixture.test.mjs", /^the \.test\.mjs suffix$/, "node --test"],
    ["lib/a.test.cjs", /^the \.test\.cjs suffix$/, "node --test"],
    ["src/lib/a.spec.ts", /^the \.spec\.ts suffix$/, "node --test"],
    ["sales-territory-POC-stage-1/scripts/test-load-real-territory.mjs", /^the test-\* prefix \(test-load-real-territory\.mjs\)$/, "node --test"],
    ["scripts/test-load-real.mjs", /^the test-\* prefix \(test-load-real\.mjs\)$/, "node --test"],
    ["scripts/test-load-real.ts", /^the test-\* prefix \(test-load-real\.ts\)$/, "node --test"],
    ["scripts/test-load-real.js", /^the test-\* prefix \(test-load-real\.js\)$/, "node --test"],
    ["apps/x/tests/check.mjs", /^a script under tests\/$/, "node --test"],
    ["test/helpers/a.js", /^a script under test\/$/, "node --test"],
  ];
  for (const [p, convention, runner] of cases) {
    const match = testFileMatch(p);
    assert.ok(match, `${p} is a test file`);
    assert.match(match.convention, convention, `${p}: the convention that matched is named`);
    assert.equal(match.runner, runner, `${p}: the runner is named`);
    assert.equal(match.path, p);
    assert.equal(isTestFile(p), true);
  }
  // A .tsx test matches, and the receipt says WHY node cannot run it: named and red, never skipped.
  const tsx = testFileMatch("apps/x/src/Settings.test.tsx");
  assert.match(tsx.runner_why, /does not transform JSX/);
  // A .ts test is runnable because node strips the types itself, and the receipt says so.
  assert.match(testFileMatch("src/lib/a.test.ts").runner_why, /strips the TypeScript types/);
});

test("a non-test file is still not matched by any convention", () => {
  for (const p of [
    "lib/a.js",
    "lib/google-keys-view.ts",
    "apps/x/src/Settings.tsx",
    "tools/fixture.mjs",
    "docs/reports/a.html",
    "testy/a.js",
    "test/a.txt",
    "scripts/loader-real-territory.mjs",
    "scripts/test-data.json",
  ]) {
    assert.equal(testFileMatch(p), null, `${p} is not a test file`);
    assert.equal(isTestFile(p), false, `${p} is not a test file`);
  }
});

test("a TypeScript test file is really run by node --test, and its counts are parsed", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-ts-test-"));
  try {
    writeFileSync(
      path.join(dir, "sample.test.ts"),
      [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'test("a typed value is equal to itself", () => { const n: number = 2; assert.equal(n, 2); });',
        'test("a second test is counted", () => { const s: string = "x"; assert.equal(s.length, 1); });',
        "",
      ].join("\n"),
      "utf8",
    );
    const ran = runTestFile(dir, "sample.test.ts");
    assert.equal(ran.ok, true, ran.why || "the TypeScript test passes");
    assert.equal(ran.ran, true);
    assert.equal(ran.pass, 2, "both tests are counted");
    assert.equal(ran.fail, 0);
    assert.equal(ran.runner, "node --test");
    assert.match(ran.matched, /\.test\.ts suffix/);
    assert.match(ran.runner_why, /strips the TypeScript types/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a .tsx test is named and RED, never skipped, because node does not transform JSX", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-tsx-test-"));
  try {
    mkdirSync(path.join(dir, "src"), { recursive: true });
    writeFileSync(path.join(dir, "src", "Settings.test.tsx"), "export const view = <div />;\n", "utf8");
    const ran = runTestFile(dir, "src/Settings.test.tsx");
    assert.equal(ran.ok, false);
    assert.equal(ran.ran, false);
    assert.equal(ran.runner, null);
    assert.match(ran.why, /does not transform JSX/);
    assert.match(ran.matched, /\.test\.tsx suffix/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- the runner the repository declares (queue row 1585) ----------

/** A fixture repository: `files` is path -> content, written under a fresh temp root. */
function fixtureTree(files) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-runner-"));
  for (const [rel, body] of Object.entries(files)) {
    const at = path.join(dir, ...rel.split("/"));
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, body, "utf8");
  }
  return dir;
}

/** A stub runner package: its `bin` entry writes the argv it was given and answers a green TAP summary. */
function stubRunner(files, { home, name, record }) {
  files[`${home}/node_modules/${name}/package.json`] = JSON.stringify({ name, version: "0.0.1", bin: "./dist/cli.mjs" });
  files[`${home}/node_modules/${name}/dist/cli.mjs`] = [
    'import { writeFileSync } from "node:fs";',
    `writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));`,
    'console.log("# tests 3");',
    'console.log("# pass 3");',
    'console.log("# fail 0");',
    "",
  ].join("\n");
}

test("a TypeScript test runs on the runner its own package.json script names, and the rule is named", () => {
  // THE ROW 1585 SHAPE, in miniature: the test is in an artifact, the script that names it lives in a SIBLING
  // `scripts/` workspace (that is where CITDEV/sales-territory-poc keeps `test:services`), and the chain starts with a
  // build step that names no file. The runner is `tsx --test`, and the argv the stub saw proves the file was appended
  // to that program rather than run by this tool's own node.
  const record = path.join(os.tmpdir(), `wag-runner-argv-${process.pid}-${Date.now()}.json`);
  const files = {
    "package.json": JSON.stringify({ name: "root", scripts: { typecheck: "tsc --noEmit" } }),
    "scripts/package.json": JSON.stringify({
      name: "scripts",
      scripts: {
        "test:services": 'pnpm --filter @workspace/api build && tsx --test "../artifacts/api/src/routes/*.test.ts" ../artifacts/api/src/routes/accounts-import.test.ts',
      },
    }),
    "artifacts/api/src/routes/accounts-import.test.ts": 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("one", () => { assert.equal(1, 1); });\n',
  };
  stubRunner(files, { home: "scripts", name: "tsx", record });
  const dir = fixtureTree(files);
  try {
    const rel = "artifacts/api/src/routes/accounts-import.test.ts";
    const plan = runnerPlan({ worktree: dir, rel });
    assert.equal(plan.runner, "tsx --test", "the program the script names is the runner");
    assert.equal(plan.runner_fallback, false, "a declared runner is not a fallback");
    assert.deepEqual(
      { package: plan.runner_declared_by.package, script: plan.runner_declared_by.script, names: plan.runner_declared_by.names },
      { package: "scripts", script: "test:services", names: "file" },
    );
    // THE SCRIPT'S OWN TEXT AND THE WAY IT NAMED THE FILE (queue row 1588): this fixture lists the file LITERALLY
    // beside a glob, and the literal is the more specific claim, so it is the one the receipt quotes.
    assert.equal(plan.runner_declared_by.via, "literal");
    assert.match(plan.runner_declared_by.script_text, /tsx --test "\.\.\/artifacts\/api\/src\/routes\/\*\.test\.ts"/);
    assert.match(plan.runner_rule, /scripts\/package\.json script "test:services" names this file and runs tsx --test/);
    const ran = runTestFile(dir, rel, { plan });
    assert.equal(ran.ok, true, ran.why || "the stub runner answers green");
    assert.equal(ran.runner, "tsx --test");
    assert.equal(ran.runner_fallback, false);
    assert.equal(ran.pass, 3, "the counts the runner printed are the counts recorded");
    const argv = JSON.parse(readFileSync(record, "utf8"));
    assert.deepEqual(argv.slice(-1), [rel], "the file is the last argument, appended to the repository's own program");
    assert.ok(argv.includes("--test"), "the script's own --test flag was kept");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(record, { force: true });
  }
});

test("a repo that declares no runner still runs its TypeScript test on the fallback, and the receipt says so", () => {
  // TODO 2 OF ROW 1585: the fallback must still RUN, and it must never read as the repository's own runner. The tmp
  // tree has no package.json at all, so nothing is declared; node strips the types and the record says fallback.
  const dir = fixtureTree({
    "src/lib/math.test.ts": [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'test("one typed value", () => { const n: number = 2; assert.equal(n, 2); });',
      "",
    ].join("\n"),
  });
  try {
    const ran = runTestFile(dir, "src/lib/math.test.ts");
    assert.equal(ran.ok, true, ran.why || "the fallback runs the TypeScript test");
    assert.equal(ran.runner, "node --test");
    assert.equal(ran.runner_fallback, true, "the receipt records that the runner was a fallback");
    assert.equal(ran.pass, 1);
    assert.match(ran.runner_rule, /declares no runner for this file.*FALLBACK/);
    // AND THE PRINTED TABLE SAYS IT, in the row and in a line of its own: a green on a guess must not look like a
    // green on the repository's runner.
    const receipt = {
      schema: "landing-receipt/2",
      phase: "pre",
      row: 1585,
      pr: 13,
      repo: "CITDEV/sales-territory-poc",
      state: "OPEN",
      excluded: [],
      files: [],
      counts: landingVerdict({ files: [], tests: [ran], phase: "pre" }).counts,
      tests: [ran],
      reports: { judged: false, pages: [], findings: [] },
      reds: [],
      ok: true,
    };
    assert.equal(receipt.counts.tests_fallback, 1, "the counts carry the fallback");
    const printed = receiptLines({ receipt, path: "/tmp/receipt.json" }).join("\n");
    assert.match(printed, /1 on the FALLBACK runner/, "the summary line counts it");
    assert.match(printed, /FALLBACK runner - 1 test file ran on node --test because no package\.json script names it/);
    assert.match(printed, /FALLBACK runner - the repository declares no runner for this file/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a declared runner this tree does not carry is RED with the script named, never silently replaced", () => {
  // FAIL CLOSED, and the reason names the script: the repository asked for tsx, the tree has no tsx, and a green from
  // `node --test` here would be a claim about a runner the repository did not choose.
  const dir = fixtureTree({
    "scripts/package.json": JSON.stringify({ scripts: { "test:routes": "tsx --test ../apps/api/src/routes/visits.test.ts" } }),
    "apps/api/src/routes/visits.test.ts": 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("one", () => assert.equal(1, 1));\n',
  });
  try {
    const rel = "apps/api/src/routes/visits.test.ts";
    const ran = runTestFile(dir, rel);
    assert.equal(ran.ok, false);
    assert.equal(ran.ran, false, "nothing was run: the declared runner is not installed");
    assert.equal(ran.runner, "tsx --test", "the runner the repository declared is still named");
    assert.match(ran.why, /tsx is not installed/);
    assert.match(ran.runner_rule, /test:routes.*runs tsx --test/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the runner rule reads the nearest package.json, needs a match, and keeps the repository's program", () => {
  // THE DECISION ITSELF, without running anything. Four shapes the row names:
  //   - a script that names the file EXACTLY wins over a farther package.json that names only its directory;
  //   - a glob that does not match the extension names nothing (`src/*.test.js` is not a `.test.ts`);
  //   - a script that names the file but runs no test runner is reported, not used;
  //   - `vitest`, `node --test --import tsx` and a `test-*` script are kept as the repository wrote them.
  const files = {
    "package.json": JSON.stringify({ scripts: { test: "vitest run apps/**/*.test.ts" } }),
    "apps/api/package.json": JSON.stringify({ scripts: { "test:routes": "node --test --import tsx src/*.test.js" } }),
    "apps/api/src/routes/accounts-import.test.ts": "export const a = 1;\n",
    "apps/api/src/routes/other.js": "export const b = 2;\n",
    "tools/package.json": JSON.stringify({ scripts: { "build-only": "tsc ../apps/api/src/routes/accounts-import.test.ts" } }),
  };
  const dir = fixtureTree(files);
  try {
    const plan = runnerPlan({ worktree: dir, rel: "apps/api/src/routes/accounts-import.test.ts" });
    // The nearest package.json above the file names only `src/*.test.js` (no match), so the ROOT's vitest glob is the
    // one that names it - a nearer package.json without a match must not stop the search.
    assert.equal(plan.runner, "vitest run", plan.runner_rule);
    assert.equal(plan.runner_declared_by.package, ".");
    // A `.js` file keeps this tool's own runner: the declared-runner rule is for files node can only strip.
    const js = runnerPlan({ worktree: dir, rel: "apps/api/src/routes/other.js" });
    assert.equal(js.runner, "node --test");
    assert.equal(js.runner_fallback, false, "a plain .js file is not a fallback");
    // A .tsx with a declared runner is RUNNABLE now, where row 1577 could only name it red: node cannot transform JSX,
    // the repository's runner can.
    const files2 = { "package.json": JSON.stringify({ scripts: { "test:ui": "vitest run src/**/*.test.tsx" } }) };
    const dir2 = fixtureTree({ ...files2, "src/Settings.test.tsx": "export const view = 1;\n" });
    try {
      const tsx = runnerPlan({ worktree: dir2, rel: "src/Settings.test.tsx" });
      assert.equal(tsx.runner, "vitest run");
      assert.equal(tsx.runner_fallback, false);
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


// ---------- the glob a script declares its tests with (queue row 1588) ----------

test("a glob in a sibling workspace script is expanded, and the file it covers runs on that script's runner", () => {
  // THE SHAPE PR 14 MEASURED, in miniature: `scripts/package.json`'s test:services names the api-server's service tests
  // ONLY by a glob that climbs out of its own directory (`../artifacts/api-server/src/services/*.test.ts`), beside two
  // files it lists literally. Before this row the `..` glob covered nothing, so the file fell back to node --test and
  // read ERR_MODULE_NOT_FOUND for its extensionless TypeScript import: a red about the runner, printed as a broken test.
  const record = path.join(os.tmpdir(), `wag-glob-argv-${process.pid}-${Date.now()}.json`);
  const scriptText = 'pnpm --filter @workspace/api-server build && tsx --test "../artifacts/api-server/src/services/*.test.ts" ../artifacts/api-server/src/routes/visits.test.ts';
  const files = {
    "package.json": JSON.stringify({ name: "root", scripts: { typecheck: "tsc --noEmit" } }),
    "scripts/package.json": JSON.stringify({
      scripts: { "test:services": scriptText, "test:settings": "tsx --test ../artifacts/api-server/src/routes/settings.test.ts" },
    }),
    "artifacts/api-server/src/services/google-keys.test.ts": "export const a = 1;\n",
    "artifacts/api-server/src/services/other.test.ts": "export const b = 2;\n",
    "artifacts/api-server/src/services/google-keys.ts": "export const source = 3;\n",
    "artifacts/api-server/src/routes/settings.test.ts": "export const d = 4;\n",
    "artifacts/api-server/src/routes/visits.test.ts": "export const e = 5;\n",
  };
  stubRunner(files, { home: "scripts", name: "tsx", record });
  const dir = fixtureTree(files);
  try {
    const rel = "artifacts/api-server/src/services/google-keys.test.ts";
    const plan = runnerPlan({ worktree: dir, rel });
    assert.equal(plan.runner, "tsx --test", plan.runner_rule);
    assert.equal(plan.runner_fallback, false, "the repository declares this file by a glob; nothing is guessed");
    assert.equal(plan.runner_declared_by.names, "file");
    assert.equal(plan.runner_declared_by.via, "glob", "the glob is the rule that named it");
    assert.equal(plan.runner_declared_by.package, "scripts");
    // THE EXPANSION, WITH ITS COUNT: the two service tests are the only files it covers. The source file beside them,
    // the routes the other scripts name, and the settings test named literally by a different script are not in it.
    assert.equal(plan.runner_glob.token, "../artifacts/api-server/src/services/*.test.ts");
    assert.equal(plan.runner_glob.matched_count, 2);
    assert.deepEqual(plan.runner_glob.matched, [
      "artifacts/api-server/src/services/google-keys.test.ts",
      "artifacts/api-server/src/services/other.test.ts",
    ]);
    assert.match(plan.runner_glob.rule, /expanded to 2 files under artifacts\/api-server\/src\/services, and this file is one of them/);
    assert.match(plan.runner_rule, /script "test:services" = pnpm --filter @workspace\/api-server build && tsx --test/);
    const ran = runTestFile(dir, rel, { plan });
    assert.equal(ran.ok, true, ran.why || "the stub runner answers green");
    assert.equal(ran.runner, "tsx --test");
    assert.equal(ran.runner_declared_by.via, "glob");
    assert.deepEqual(JSON.parse(readFileSync(record, "utf8")).slice(-1), [rel], "the file is appended to tsx --test");
    // AND THE TABLE QUOTES BOTH the script's own text and the expansion, with the count (the row's second ask).
    const receipt = {
      schema: "landing-receipt/2",
      phase: "pre",
      row: 1588,
      pr: 14,
      repo: "CITDEV/sales-territory-poc",
      state: "OPEN",
      excluded: [],
      files: [],
      counts: landingVerdict({ files: [], tests: [ran], phase: "pre" }).counts,
      tests: [ran],
      reports: { judged: false, pages: [], findings: [] },
      reds: [],
      ok: true,
    };
    const printed = receiptLines({ receipt, path: "/tmp/receipt.json" }).join("\n");
    assert.match(printed, /landing-receipt: glob - artifacts\/api-server\/src\/services\/google-keys\.test\.ts: the glob "\.\.\/artifacts\/api-server\/src\/services\/\*\.test\.ts" .* expanded to 2 files/);
    assert.match(printed, /script text "pnpm --filter @workspace\/api-server build && tsx --test/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(record, { force: true });
  }
});

test("a bare test script is the repository's runner for a file no glob names, and says it named no file", () => {
  // THE SECOND HALF OF THE ROW: a repository may declare its runner in a script that names nothing at all (`test:
  // "vitest run"`). That is the repository's own runner for a file no glob lists, and the record says it is a SUITE
  // script - never that it named this file - so the receipt cannot be read as a file match that was not made.
  const record = path.join(os.tmpdir(), `wag-suite-argv-${process.pid}-${Date.now()}.json`);
  const files = {
    "package.json": JSON.stringify({ scripts: { test: "vitest run", "test:other": "vitest run src/other/**/*.test.ts" } }),
    "src/lib/math.test.ts": "export const a = 1;\n",
    "src/other/one.test.ts": "export const b = 2;\n",
  };
  stubRunner(files, { home: ".", name: "vitest", record });
  const dir = fixtureTree(files);
  try {
    const rel = "src/lib/math.test.ts";
    const plan = runnerPlan({ worktree: dir, rel });
    assert.equal(plan.runner, "vitest run", plan.runner_rule);
    assert.equal(plan.runner_fallback, false);
    assert.equal(plan.runner_declared_by.names, "suite");
    assert.equal(plan.runner_declared_by.via, "suite");
    assert.equal(plan.runner_glob, null, "a bare script carries no glob, so nothing is expanded for it");
    assert.equal(plan.runner_declared_by.glob, null);
    assert.match(plan.runner_rule, /script "test" = vitest run runs vitest run and names no file at all/);
    const ran = runTestFile(dir, rel, { plan });
    assert.equal(ran.ok, true, ran.why || "the stub runner answers green");
    assert.deepEqual(JSON.parse(readFileSync(record, "utf8")), ["run", rel], "vitest gets run plus the file");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(record, { force: true });
  }
});

test("an unresolved module import under the fallback runner is a RUNNER MISMATCH, and the landing stays RED", () => {
  // NEVER WEAKEN A PASS, AND NEVER CALL A RUNNER GAP A BROKEN TEST (queue row 1588). The file below has no repository
  // runner declared, so node --test strips its types and cannot resolve the extensionless relative import - exactly the
  // error PR 14's receipt printed over google-keys.test.ts. The run is RED (the file is unproved), the record says the
  // red is the runner's, and the printed table says so in the row and in a line of its own.
  const dir = fixtureTree({
    "src/lib/broken.test.ts": 'import test from "node:test";\nimport { thing } from "./missing";\ntest("one", () => { thing(); });\n',
  });
  try {
    const rel = "src/lib/broken.test.ts";
    const ran = runTestFile(dir, rel);
    assert.equal(ran.ok, false, "an unproved file is never green");
    assert.equal(ran.runner_fallback, true);
    assert.equal(ran.failure_kind, "runner");
    assert.equal(ran.import_failure.code, "ERR_MODULE_NOT_FOUND");
    assert.match(ran.why, /RUNNER MISMATCH, not a failing test/);
    assert.match(ran.why, /declares no runner that names this file, so the file is UNPROVED/);
    const verdict = landingVerdict({ files: [], tests: [ran], phase: "pre" });
    assert.equal(verdict.ok, false, "a runner mismatch is still a red landing");
    assert.equal(verdict.reds.length, 1);
    assert.equal(verdict.reds[0].kind, "runner", "filed as a runner mismatch, not as a failing test");
    assert.match(verdict.reds[0].message, /is UNPROVED - RUNNER MISMATCH/);
    assert.equal(verdict.counts.tests_runner_mismatch, 1);
    assert.equal(verdict.counts.tests_ok, 0);
    const printed = receiptLines({
      receipt: {
        schema: "landing-receipt/2",
        phase: "pre",
        row: 1588,
        pr: 14,
        repo: "CITDEV/sales-territory-poc",
        state: "OPEN",
        excluded: [],
        files: [],
        counts: verdict.counts,
        tests: [ran],
        reports: { judged: false, pages: [], findings: [] },
        reds: verdict.reds,
        ok: false,
      },
      path: "/tmp/receipt.json",
    }).join("\n");
    assert.match(printed, /RED \(runner mismatch\)/);
    assert.match(printed, /RUNNER MISMATCH - 1 test file could not be loaded by this tool's fallback runner/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test("installed node_modules are linked into a throwaway tree, and unlinked without touching the checkout", () => {
  // DEPENDENCIES ARE NOT CONTENT (row 1577): a test that imports react cannot run in a tree cut from a commit, because
  // node_modules is never committed. The link makes the tree runnable without copying the checkout's packages into it.
  const root = mkdtempSync(path.join(os.tmpdir(), "wag-deps-"));
  try {
    const checkout = path.join(root, "checkout");
    const tree = path.join(root, "tree");
    mkdirSync(path.join(checkout, "node_modules", "left-pad"), { recursive: true });
    writeFileSync(path.join(checkout, "node_modules", "left-pad", "package.json"), '{"name":"left-pad"}');
    mkdirSync(path.join(checkout, "apps", "web", "node_modules", "dep"), { recursive: true });
    writeFileSync(path.join(checkout, "apps", "web", "node_modules", "dep", "package.json"), '{"name":"dep"}');
    mkdirSync(path.join(checkout, "apps", "web", "src"), { recursive: true });
    mkdirSync(path.join(tree, "apps", "web", "src"), { recursive: true });
    const linked = linkDependencies(checkout, tree);
    assert.deepEqual(linked.linked.slice().sort(), ["apps/web/node_modules", "node_modules"]);
    assert.deepEqual(linked.errors, []);
    assert.equal(readFileSync(path.join(tree, "node_modules", "left-pad", "package.json"), "utf8"), '{"name":"left-pad"}');
    assert.equal(existsSync(path.join(tree, "apps", "web", "node_modules", "dep", "package.json")), true);
    const removed = unlinkDependencies(tree);
    assert.equal(removed.length, 2, "both links were taken out before the tree is deleted");
    assert.equal(existsSync(path.join(tree, "node_modules")), false, "the link is gone");
    assert.equal(existsSync(path.join(checkout, "node_modules", "left-pad", "package.json")), true, "the checkout's packages are untouched");
    assert.equal(existsSync(path.join(checkout, "apps", "web", "node_modules", "dep", "package.json")), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the reports rule is not re-implemented: no touched page means not applicable, and a missing merge commit is red", () => {
  const none = judgeReports({ repo: process.cwd(), pagePaths: ["lib/a.js"], mergeCommit: "a".repeat(40) });
  assert.equal(none.judged, false);
  assert.equal(none.ok, true);
  const unmerged = judgeReports({ repo: process.cwd(), pagePaths: ["docs/reports/a.html"], mergeCommit: null });
  assert.equal(unmerged.judged, true);
  assert.equal(unmerged.ok, false);
  assert.match(unmerged.findings[0].message, /names no merge commit/);
});

test("the landing hook never throws, whatever it is handed", () => {
  const step = landingReceiptStep({ repo: path.join(os.tmpdir(), "wag-no-such-repo-1576"), pr: 1, fetch: false, phase: "pre" });
  assert.equal(step.ok, false);
  assert.match(step.lines.join("\n"), /landing-receipt:/);
});

// ---------- the real repository half ----------

/**
 * A real origin (a bare repo), a real main carrying `test/pass.test.js` and a landing page, and a branch that changes
 * one source file, the page and package.json, and adds ONE test. `testBody` decides what that test asserts, so the
 * same fixture is the clean landing or the planted red. `land()` merges the branch into main the way the landing does
 * (a no-ff merge, the tag on the merge commit) and publishes main, so every read below is compared with a real
 * origin/main.
 */
function fixture({ name, testBody = "assert.equal(1, 1)", versionless = false, declare = null, mergeSubject = null, extraFiles = null, baseFiles = null }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wag-verify-${name}-`));
  const origin = path.join(dir, "origin.git");
  const repo = path.join(dir, "repo");
  git(dir, "init", "-q", "--bare", origin);
  git(dir, "init", "-q", repo);
  configureRepo(repo);
  // THE FIXTURE'S LINE ENDINGS ARE THE FIXTURE'S, not the host's: a global core.autocrlf=true turns a one-line change
  // written by a test into a whole-file change on the next checkout, which is how a rebase fixture conflicts over a
  // line nobody changed.
  git(repo, "config", "core.autocrlf", "false");
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    writeFileSync(path.join(repo, rel), text, "utf8");
  };
  const page = (version) => `<!doctype html><html><head><meta name="landing-version" content="${version}"><title>fixture</title></head><body>fixture</body></html>\n`;
  // A REPOSITORY WITH NO VERSION AT ALL (queue row 1563): no manifest, and pages whose head carries no release line.
  // This is the shape of IA/ai-pipeline-gui and IA/ai-development-factory, whose three receipts went red on
  // "package.json in the tree being judged has no readable version" while every touched blob matched.
  const prose = (mark) => `<!doctype html><html><head><title>fixture</title></head><body>fixture ${mark}</body></html>\n`;
  if (!versionless) write("package.json", `${JSON.stringify({ name: "fixture", version: "1.0.0", type: "module" }, null, 2)}\n`);
  if (declare) write(".landing-version.json", `${JSON.stringify(declare, null, 2)}\n`);
  write("test/pass.test.js", "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('one', () => assert.equal(1, 1));\n");
  write("lib/thing.js", "export const thing = 'v1';\n");
  write("docs/reports/fixture-page.html", versionless ? prose("base") : page("1.0.0"));
  for (const [rel, text] of Object.entries(baseFiles || {})) write(rel, text);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "base");
  git(repo, "branch", "-M", "main");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "-q", "origin", "main:main");
  git(repo, "fetch", "-q", "origin");

  // The branch the pull request comes from: one new test (whose body is the case under test), one source change and
  // the page the landing will carry.
  git(repo, "checkout", "-q", "-b", "pr");
  write("test/new.test.js", `import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('the new one', () => ${testBody});\n`);
  write("lib/thing.js", "export const thing = 'v2';\n");
  if (!versionless) write("package.json", `${JSON.stringify({ name: "fixture", version: "1.1.0", type: "module" }, null, 2)}\n`);
  write("docs/reports/fixture-page.html", versionless ? prose("the change") : page("1.1.0"));
  for (const [rel, text] of Object.entries(extraFiles || {})) write(rel, text);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "the change under test");
  const tip = git(repo, "rev-parse", "HEAD");

  return {
    dir,
    repo,
    origin,
    tip,
    write,
    commit(message) {
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "-m", message);
      const sha = git(repo, "rev-parse", "HEAD");
      git(repo, "push", "-q", "origin", "main:main");
      git(repo, "fetch", "-q", "origin");
      return sha;
    },
    /** Merge the branch into main, tag the merge, and publish main the way a landing does. */
    land({ tag = "v1.1.0", subject = mergeSubject || `Merge pull request #${PR_NUMBER}` } = {}) {
      git(repo, "checkout", "-q", "main");
      git(repo, "merge", "-q", "--no-ff", "pr", "-m", subject);
      const merge = git(repo, "rev-parse", "HEAD");
      if (tag) git(repo, "tag", "-a", tag, "-m", tag);
      git(repo, "push", "-q", "origin", "main:main", ...(tag ? ["--tags"] : []));
      git(repo, "fetch", "-q", "origin");
      return merge;
    },
    /**
     * A SECOND landing, straight on main, while this branch is still open (bug 21's shape: two landings minutes
     * apart). It touches `rel` and lands before this branch is rebased, so the rebase replays this branch's change on
     * top of it.
     */
    mainMove(rel, text, message = "a parallel landing") {
      git(repo, "checkout", "-q", "main");
      write(rel, text);
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "-m", message);
      const sha = git(repo, "rev-parse", "HEAD");
      git(repo, "push", "-q", "origin", "main:main");
      git(repo, "fetch", "-q", "origin");
      return sha;
    },
    /** The rebase the lander does onto the moved base: the branch tip gets a NEW sha, and is force-pushed. */
    rebasePr() {
      git(repo, "checkout", "-q", "pr");
      git(repo, "rebase", "-q", "origin/main");
      const sha = git(repo, "rev-parse", "HEAD");
      git(repo, "push", "-q", "-f", "origin", "pr:pr");
      git(repo, "checkout", "-q", "main");
      return sha;
    },
    /** The merge a linear-history landing makes: main fast-forwards to the rebased commit. */
    landRebased({ tag = "v1.1.0" } = {}) {
      git(repo, "checkout", "-q", "main");
      git(repo, "merge", "-q", "--ff-only", "pr");
      const merge = git(repo, "rev-parse", "HEAD");
      if (tag) git(repo, "tag", "-a", tag, "-m", tag);
      git(repo, "push", "-q", "origin", "main:main", ...(tag ? ["--tags"] : []));
      git(repo, "fetch", "-q", "origin");
      return merge;
    },
    prJson(files, mergeCommit, { url = "https://example.invalid/pull/4242", repo: repoName = null, head = tip } = {}) {
      const file = path.join(dir, `pr-${PR_NUMBER}.json`);
      writeFileSync(
        file,
        JSON.stringify(
          {
            number: PR_NUMBER,
            url,
            ...(repoName ? { repo: repoName } : {}),
            state: "MERGED",
            mergeCommit: mergeCommit ? { oid: mergeCommit } : null,
            baseRefName: "main",
            headRefName: "pr",
            headRefOid: head,
            files: files.map((p) => ({ path: p })),
          },
          null,
          2,
        ),
        "utf8",
      );
      return file;
    },
    worktrees() {
      return git(repo, "worktree", "list").split("\n").filter(Boolean).length;
    },
    done() {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

const TOUCHED = ["docs/reports/fixture-page.html", "lib/thing.js", "package.json", "test/new.test.js"];
const run = (box, record, stateDir, phase, extra = {}) =>
  verifyLanding({ repo: box.repo, prJson: record, stateDir, fetch: true, timeoutS: 90, budgetS: 300, row: 1576, phase, ...extra });

test("ONE test run per landing: the pre-flight runs the touched test on the rebase, the post-merge proof is free", { timeout: 240000 }, async (t) => {
  const box = fixture({ name: "green" });
  try {
    const stateDir = path.join(box.dir, "state");
    const before = box.worktrees();
    const pre = run(box, box.prJson(TOUCHED, null), stateDir, "pre");
    assert.equal(pre.code, 0, `the pre-flight must be green: ${JSON.stringify(pre.receipt && pre.receipt.reds)}`);
    assert.equal(pre.receipt.phase, "pre");
    assert.equal(pre.receipt.test_runs, 1, "the touched test ran once, before the merge");
    assert.equal(pre.receipt.tested_sha && pre.receipt.tested_sha.length, 40, "the tested sha is recorded");
    assert.equal(pre.receipt.tests[0].pass, 1);
    assert.equal(box.worktrees(), before, "the throwaway rebase was removed");

    const merge = box.land();
    const post = run(box, box.prJson(TOUCHED, merge), stateDir, "post");
    assert.equal(post.code, 0, `the post-merge proof must be green: ${JSON.stringify(post.receipt && post.receipt.reds)}`);
    assert.equal(post.receipt.phase, "post");
    assert.equal(post.receipt.merge_commit, merge);
    assert.equal(post.receipt.test_runs, 0, "NO test process after the merge");
    assert.equal(post.receipt.test_reused, 1, "the pre-flight's counts are reused");
    assert.equal(post.receipt.counts.files_ok, TOUCHED.length - 1, "every touched blob that is content matches the tested commit");
    assert.equal(post.receipt.counts.files_excluded, 1, "package.json is the landing's own file, excluded by name (row 1573)");
    assert.deepEqual(post.receipt.excluded.map((one) => one.path), ["package.json"]);
    assert.match(String(post.receipt.excluded[0].why), /version line/);
    // WHAT WAS COMPARED AGAINST, NAMED (row 1573): the merge commit's own tree, read at the tested commit. A later render
    // on main can move neither of those, which is the whole point of the receipt.
    assert.equal(post.receipt.compare.against, "merge_commit");
    assert.equal(post.receipt.compare.ref, merge);
    assert.equal(post.receipt.compare.tip, pre.receipt.tested_sha, "the left-hand blobs were read at the tested commit");
    assert.deepEqual(post.receipt.compare.excluded, ["package.json"]);
    assert.match(post.receipt.compare.why, /merge commit's own tree/);
    assert.equal(post.receipt.reports.judged, true);
    assert.equal(post.receipt.reports.ok, true);
    assert.match(String(post.receipt.run_reason), /carries the tested tree/);
    assert.equal(readReceipt(stateDir, PR_NUMBER).phase, "post");

    // A repeated check of the same content starts nothing either.
    const again = run(box, box.prJson(TOUCHED, merge), stateDir, "post");
    assert.equal(again.code, 0);
    assert.equal(again.receipt.test_runs, 0);

    // THE DOOR: the pre-flight alone does not close the row, the post-merge receipt does.
    const panel = await doorPanel(t, stateDir);
    const row = panel.add({ title: "LANDING: the clean one", detail: `PR #${PR_NUMBER} MERGED at 1.1.0`, selfLanded: { runId: "job-1", pr: PR_NUMBER, state: "MERGED" } });
    const allowed = await panel.call({ assistantId: "assistant-1", action: "state", id: row.id, state: "done", by: "assistant-3", reason: "green receipt" });
    assert.equal(allowed.status, 200, `a green post-merge receipt lets the done through, got ${allowed.status} ${JSON.stringify(allowed.payload)}`);
    assert.equal(panel.row(row.id).state, "done");
  } finally {
    box.done();
  }
});

test("a planted red is a RED pre-flight and exit 1, and the queue REFUSES the done with the command", { timeout: 240000 }, async (t) => {
  const box = fixture({ name: "red", testBody: "assert.equal(2, 1)" });
  try {
    const stateDir = path.join(box.dir, "state");
    const before = box.worktrees();
    const pre = run(box, box.prJson(TOUCHED, null), stateDir, "pre");
    assert.equal(pre.code, 1, "a red receipt exits 1");
    assert.equal(box.worktrees(), before, "a RED run removes its box too - the cleanup is not conditional on green");
    assert.equal(pre.receipt.ok, false);
    const red = pre.receipt.reds.filter((r) => r.kind === "test");
    assert.equal(red.length, 1, "the red names the test that failed");
    assert.match(red[0].message, /test\/new\.test\.js FAILS \(0 pass, 1 fail\)/);
    assert.match(red[0].message, /2 !== 1/);
    assert.equal(readReceipt(stateDir, PR_NUMBER).ok, false);

    const panel = await doorPanel(t, stateDir);
    const row = panel.add({ title: "LANDING: the planted red", detail: `PR #${PR_NUMBER} MERGED at 1.1.0`, selfLanded: { runId: "job-1", pr: PR_NUMBER, state: "MERGED" } });
    const refused = await panel.call({ assistantId: "assistant-1", action: "state", id: row.id, state: "done", by: "assistant-3", reason: "landed" });
    assert.equal(refused.status, 400, `the done must be refused, got ${refused.status} ${JSON.stringify(refused.payload)}`);
    assert.match(String(refused.payload.error), /landing receipt is RED/);
    assert.match(String(refused.payload.error), /test\/new\.test\.js FAILS/);
    assert.match(String(refused.payload.error), new RegExp(`npm run verify:landing -- ${PR_NUMBER}`));
    assert.notEqual(panel.row(row.id).state, "done", "the row on disk did not move");
  } finally {
    box.done();
  }
});

test("a receipt whose merge commit does not carry a touched blob is RED even though the test passes", { timeout: 240000 }, () => {
  const box = fixture({ name: "blob" });
  try {
    const stateDir = path.join(box.dir, "state");
    const pre = run(box, box.prJson(TOUCHED, null), stateDir, "pre");
    assert.equal(pre.code, 0);
    box.land();
    // The landing that "carried" the PR did not take lib/thing.js: main is put back to the base's file while the test
    // the PR adds is still there and still passes. That is the shape of a merge that dropped a file.
    box.write("lib/thing.js", "export const thing = 'v1';\n");
    const merge = box.commit("a landing that did not carry lib/thing.js");
    const post = run(box, box.prJson(TOUCHED, merge), stateDir, "post");
    assert.equal(post.code, 1);
    assert.equal(post.receipt.ok, false);
    const blobRed = post.receipt.reds.filter((r) => r.kind === "blob");
    assert.equal(blobRed.length, 1, "exactly the one file the merge dropped is red");
    assert.match(blobRed[0].message, /lib\/thing\.js is/);
    assert.equal(post.receipt.tests[0].ok, true, "the test passes at main - the receipt is red on the blob alone");
    assert.equal(post.receipt.reds.filter((r) => r.kind === "test").length, 0);
    assert.match(String(post.receipt.run_reason), /main moved underneath/, "the re-run happens only because the merge is not the tested content");
  } finally {
    box.done();
  }
});

test("a landing that rewrites its own CHANGELOG is GREEN and names it, and a dropped file in the same landing is still RED (row 1573)", { timeout: 240000 }, () => {
  const box = fixture({ name: "owned", extraFiles: { "CHANGELOG.md": "# Changelog\n\n## 1.1.0\n\n- the branch's own render\n" } });
  try {
    const stateDir = path.join(box.dir, "state");
    const touched = [...TOUCHED, "CHANGELOG.md"];
    const pre = run(box, box.prJson(touched, null), stateDir, "pre");
    assert.equal(pre.code, 0, `the pre-flight must be green: ${JSON.stringify(pre.receipt && pre.receipt.reds)}`);
    box.land();
    // THE SHAPE PR #1669 LANDED IN: the changelog and the version line main keeps are the LANDER's bytes, written after
    // the merge from the merged history, not the branch's copy. Before this row that was one red blob and a held row.
    box.write("CHANGELOG.md", "# Changelog\n\n## 1.0.0\n\n- the base's history, re-rendered by the lander\n");
    box.write("package.json", `${JSON.stringify({ name: "fixture", version: "1.1.1", type: "module" }, null, 2)}\n`);
    const render = box.commit("docs: render the changelog");
    const post = run(box, box.prJson(touched, render), stateDir, "post");
    assert.equal(post.code, 0, `a render is not content the landing dropped: ${JSON.stringify(post.receipt && post.receipt.reds)}`);
    assert.deepEqual(post.receipt.reds, []);
    assert.deepEqual(post.receipt.excluded.map((one) => one.path), ["package.json", "CHANGELOG.md"], "both are named in the receipt, in the order the PR lists them");
    const changelog = post.receipt.excluded.find((one) => one.path === "CHANGELOG.md");
    assert.notEqual(changelog.tip, changelog.merge, "the two blobs really do differ - the receipt says it did not compare them, and records both");
    assert.match(String(changelog.why), /renders the changelog/);
    assert.equal(post.receipt.counts.files_excluded, 2);
    assert.equal(post.receipt.counts.files_ok, touched.length - 2, "only the paths that are content were compared");
    // A GREEN RECEIPT WITH EXCLUSIONS MUST NOT READ AS "EVERYTHING MATCHED": the printed table names what was left out,
    // in the counts line and again as its own line per path.
    assert.match(reqLines(post), /3\/3 files identical, 2 paths the landing writes itself excluded by name/);
    assert.match(reqLines(post), /excluded by name \(package\.json, CHANGELOG\.md\)/);
    assert.match(reqLines(post), /landing-receipt: excluded - CHANGELOG\.md: the lander renders the changelog/);
    assert.match(reqLines(post), /EXCLUDED \(the landing writes it\)/);

    // THE HALF THAT MUST STAY RED: the same landing, with lib/thing.js dropped on top of the render.
    box.write("lib/thing.js", "export const thing = 'v1';\n");
    const dropped = box.commit("a landing that did not carry lib/thing.js");
    const red = run(box, box.prJson(touched, dropped), stateDir, "post");
    assert.equal(red.code, 1, "content the merge dropped is still a red landing");
    const blobReds = red.receipt.reds.filter((r) => r.kind === "blob");
    assert.equal(blobReds.length, 1, "exactly the file that genuinely differs");
    assert.equal(blobReds[0].path, "lib/thing.js");
    assert.match(blobReds[0].message, /lib\/thing\.js is blob [0-9a-f]{7} at the merge commit [0-9a-f]{7}/);
    assert.equal(red.receipt.excluded.length, 2, "the lander-owned paths stay named, and stay out of the reds");
  } finally {
    box.done();
  }
});

test("a PR that touches no test file cuts no worktree, and a row that names no PR closes untouched", { timeout: 240000 }, async (t) => {
  const box = fixture({ name: "notest" });
  try {
    const stateDir = path.join(box.dir, "state");
    const before = box.worktrees();
    const files = ["docs/reports/fixture-page.html", "lib/thing.js", "package.json"];
    const pre = run(box, box.prJson(files, null), stateDir, "pre");
    assert.equal(pre.code, 0);
    assert.equal(pre.receipt.counts.tests, 0, "no test file was touched, so none was run");
    assert.equal(box.worktrees(), before, "no worktree was made to run nothing");
    const merge = box.land();
    const post = run(box, box.prJson(files, merge), stateDir, "post");
    assert.equal(post.code, 0);
    assert.equal(post.receipt.counts.tests, 0);
    assert.equal(box.worktrees(), before, "and none after the merge either");

    const panel = await doorPanel(t, stateDir);
    const research = panel.add({ title: "research: read the reaper", detail: "answered; there is nothing to land and no pull request" });
    const closed = await panel.call({ assistantId: "assistant-1", action: "state", id: research.id, state: "done", by: "assistant-3", reason: "answered, nothing landed" });
    assert.equal(closed.status, 200, `a row with no PR must close, got ${closed.status} ${JSON.stringify(closed.payload)}`);
    assert.equal(panel.row(research.id).state, "done");
  } finally {
    box.done();
  }
});

test("the reader is never blocked, and a row that names a different PR still needs its own receipt", { timeout: 240000 }, async (t) => {
  const box = fixture({ name: "door" });
  try {
    const stateDir = path.join(box.dir, "state");
    const merge = box.land();
    run(box, box.prJson(TOUCHED, null), stateDir, "pre");
    run(box, box.prJson(TOUCHED, merge), stateDir, "post");
    const panel = await doorPanel(t, stateDir);

    const other = panel.add({ title: "LANDING: another PR", detail: "PR #5150 MERGED", selfLanded: { runId: "job-1", pr: 5150, state: "MERGED" } });
    const byReader = await panel.call({ assistantId: "assistant-1", action: "state", id: other.id, state: "done", by: "reader", reason: "closing by hand" });
    assert.equal(byReader.status, 200, `the reader is never blocked, got ${byReader.status} ${JSON.stringify(byReader.payload)}`);
    assert.equal(panel.row(other.id).state, "done");

    const third = panel.add({ title: "LANDING: no receipt at all", detail: "PR #5151 MERGED", selfLanded: { runId: "job-1", pr: 5151, state: "MERGED" } });
    const refused = await panel.call({ assistantId: "assistant-1", action: "state", id: third.id, state: "done", by: "assistant-3", reason: "claiming" });
    assert.equal(refused.status, 400);
    assert.match(String(refused.payload.error), /no landing receipt/);
    assert.match(String(refused.payload.error), /npm run verify:landing -- 5151/);
  } finally {
    box.done();
  }
});

// ---------- the three measured defects (queue row 1563) ----------

test("a repository with no version has its page judged, and the receipt says in which mode and why", { timeout: 240000 }, () => {
  const box = fixture({ name: "noversion", versionless: true });
  try {
    const stateDir = path.join(box.dir, "state");
    const files = ["docs/reports/fixture-page.html", "lib/thing.js", "test/new.test.js"];
    const merge = box.land({ tag: null });
    const record = box.prJson(files, merge, { url: "https://github.com/fixture-org/no-version/pull/4242" });
    const post = run(box, record, stateDir, "post");
    assert.equal(post.code, 0, `a page in a versionless repository must be judged green, got ${JSON.stringify(post.receipt && post.receipt.reds)}`);
    // WHAT IT JUDGED, AND WHY: the count is a judged page, and the mode and sentence say no release line could be
    // compared - the three receipts of 2026-12-29 went red precisely because this was a code 2 "nothing judged".
    assert.equal(post.receipt.reports.judged, true);
    assert.equal(post.receipt.reports.ok, true);
    assert.equal(post.receipt.reports.mode, "no-release-line");
    assert.equal(post.receipt.reports.version, null);
    assert.equal(post.receipt.reports.declared_by, "none");
    assert.match(String(post.receipt.reports.why), /no manifest/);
    assert.equal(post.receipt.reports.pages.length, 1, "the touched page was named");
    assert.equal(post.receipt.counts.reports, 1);
    // AND THE RECEIPT IS KEYED BY THE REPOSITORY the record's url names.
    assert.equal(post.receipt.repo, "fixture-org/no-version");
    assert.match(String(post.path).replace(/\\/g, "/"), /landing-receipts\/pr-4242-fixture-org-no-version\.json$/);
    assert.equal(readReceipt(stateDir, PR_NUMBER, "fixture-org/no-version").ok, true);
    assert.match(reqLines(post), /judged with NO RELEASE LINE \(no-release-line\)/);
  } finally {
    box.done();
  }
});

test("a repository that declares it carries no release line is judged by that declaration, and the flag is recorded too", { timeout: 240000 }, () => {
  const declared = fixture({ name: "declared", versionless: true, declare: { releaseLine: false, why: "this repository ships no versioned releases" } });
  const flagged = fixture({ name: "flagged", versionless: true });
  try {
    const files = ["docs/reports/fixture-page.html", "lib/thing.js"];
    const mergeA = declared.land({ tag: null });
    const a = run(declared, declared.prJson(files, mergeA, { repo: "owner-a/prose-only" }), path.join(declared.dir, "state"), "post");
    assert.equal(a.code, 0, JSON.stringify(a.receipt && a.receipt.reds));
    assert.equal(a.receipt.reports.mode, "no-release-line");
    assert.equal(a.receipt.reports.declared_by, "file");
    assert.match(String(a.receipt.reports.why), /\.landing-version\.json declares this repository carries no release line/);

    // THE FLAG: the same repository without a declaration is judged green, and the receipt records that the run said
    // so itself (reports.declared_by "flag", no_release_line true, and the sentence carries the flag).
    const mergeB = flagged.land({ tag: null });
    const b = run(flagged, flagged.prJson(files, mergeB, { repo: "owner-b/prose-only" }), path.join(flagged.dir, "state"), "post", { noReleaseLine: true });
    assert.equal(b.code, 0, JSON.stringify(b.receipt && b.receipt.reds));
    assert.equal(b.receipt.no_release_line, true);
    assert.equal(b.receipt.reports.declared_by, "flag");
    assert.match(String(b.receipt.reports.why), /--no-release-line/);
  } finally {
    declared.done();
    flagged.done();
  }
});

test("a .test.mjs under tools/ is run, and a failing one makes the receipt RED and names the file", { timeout: 240000 }, () => {
  // The fourth defect (queue row 1563): pr-120 in IA/ai-development-factory added tools/s504-exit-fixture.test.mjs,
  // the matcher required `^test/`, and the receipt said "the PR touched no test file" - a green that could hide an
  // unproven test. Here the same shape is planted with a FAILING body: it must be counted, run, and named red.
  const box = fixture({
    name: "mjsred",
    extraFiles: {
      "tools/new-fixture.test.mjs": "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('the mjs one', () => assert.equal(2, 1));\n",
    },
  });
  try {
    const stateDir = path.join(box.dir, "state");
    const files = ["lib/thing.js", "package.json", "tools/new-fixture.test.mjs"];
    const merge = box.land();
    const post = run(box, box.prJson(files, merge), stateDir, "post");
    assert.equal(post.code, 1, "a failing .test.mjs is a red receipt");
    assert.equal(post.receipt.counts.tests, 1, "the touched .test.mjs was counted as a test");
    assert.equal(post.receipt.test_runs, 1, "and it really ran");
    const reds = post.receipt.reds.filter((r) => r.kind === "test");
    assert.equal(reds.length, 1, JSON.stringify(post.receipt.reds));
    assert.match(reds[0].message, /tools\/new-fixture\.test\.mjs FAILS/);
    assert.doesNotMatch(String(post.receipt.run_reason), /touched no test file/, "the reason no longer says no test was touched");
  } finally {
    box.done();
  }
});

test("two repositories' same-numbered PRs write two receipts, and a green in one never covers the other", { timeout: 240000 }, () => {
  const box = fixture({ name: "tworepos" });
  try {
    const stateDir = path.join(box.dir, "state");
    const merge = box.land();
    const mergeParent = git(box.repo, "rev-parse", `${merge}^1`);
    const noTest = ["docs/reports/fixture-page.html", "lib/thing.js", "package.json"];

    const green = run(box, box.prJson(TOUCHED, merge, { repo: "owner-a/repo" }), stateDir, "post", { repoKey: "owner-a/repo" });
    assert.equal(green.code, 0, JSON.stringify(green.receipt && green.receipt.reds));
    // The same number, another repository, and a "merge" that did not carry the branch: a RED receipt for owner-b.
    const red = run(box, box.prJson(noTest, mergeParent, { repo: "owner-b/repo" }), stateDir, "post", { repoKey: "owner-b/repo" });
    assert.equal(red.code, 1, "the second repository's receipt is its own, and it is red on the blobs");

    assert.notEqual(green.path, red.path, "one file per repository, not pr-4242.json for both");
    assert.match(String(green.path).replace(/\\/g, "/"), /pr-4242-owner-a-repo\.json$/);
    assert.match(String(red.path).replace(/\\/g, "/"), /pr-4242-owner-b-repo\.json$/);
    assert.equal(readReceipts(stateDir).length, 2);
    assert.equal(readReceipt(stateDir, PR_NUMBER, "owner-a/repo").ok, true);
    assert.equal(readReceipt(stateDir, PR_NUMBER, "owner-b/repo").ok, false);
    assert.equal(readReceipt(stateDir, PR_NUMBER, "owner-c/repo"), null, "no receipt answers for a repository that has none");

    const receipts = readReceipts(stateDir);
    // THE DOOR, SCOPED BY REPOSITORY: owner-a's row closes on its own green; owner-b's row is refused on its own red;
    // a row that names no repository is refused as ambiguous rather than handed another repository's green.
    assert.equal(doneReceiptRefusal({ row: { id: 41, selfLanded: { pr: 4242 } }, by: "assistant-3", receipts, repo: "owner-a/repo" }), null);
    const refusedB = doneReceiptRefusal({ row: { id: 42, selfLanded: { pr: 4242 } }, by: "assistant-3", receipts, repo: "owner-b/repo" });
    assert.equal(refusedB.ok, false);
    assert.match(refusedB.error, /landing receipt is RED/);
    const ambiguous = doneReceiptRefusal({ row: { id: 43, selfLanded: { pr: 4242 } }, by: "assistant-3", receipts });
    assert.equal(ambiguous.ok, false);
    assert.match(ambiguous.error, /owner-a\/repo and owner-b\/repo/);
    assert.match(ambiguous.error, /--repo-key/);
    // And a row that names its repository in reviewPr is judged against that repository, never the other one.
    const reviewed = doneReceiptRefusal({ row: { id: 44, reviewPr: "owner-b/repo#4242" }, by: "assistant-3", receipts });
    assert.equal(reviewed.ok, false);
    assert.match(reviewed.error, /landing receipt is RED/);
  } finally {
    box.done();
  }
});

test("a Bitbucket PR is read end to end: state, head, changes and the merge commit found by its subject", { timeout: 240000 }, async () => {
  // THE STAND-IN IS A SEPARATE PROCESS. The verifier's HTTP read is synchronous (curl blocks the event loop), so a
  // server in this process could never accept the connection - the test would deadlock, not fail. A child node
  // serves the two Bitbucket endpoints, refuses anything without the exact Bearer token, logs each request, and is
  // killed when the test ends.
  const files = ["docs/reports/fixture-page.html", "lib/thing.js", "package.json", "test/new.test.js"];
  const box = fixture({ name: "bitbucket", mergeSubject: "Merge pull request #79 in IA/ai-pipeline-gui from feature/the-change to main" });
  let child = null;
  try {
    const merge = box.land();
    const mergeParent = git(box.repo, "rev-parse", `${merge}^1`);
    const standin = path.join(box.dir, "bitbucket-standin.mjs");
    const log = path.join(box.dir, "bitbucket-requests.log");
    writeFileSync(
      standin,
      `import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
const files = JSON.parse(process.env.WAG_BB_FILES);
const head = process.env.WAG_BB_HEAD;
const parent = process.env.WAG_BB_PARENT;
const token = process.env.WAG_BB_TOKEN;
const log = process.env.WAG_BB_LOG;
const server = createServer((req, res) => {
  appendFileSync(log, req.url + " " + (req.headers.authorization || "(none)") + "\\n");
  if (req.headers.authorization !== "Bearer " + token) {
    res.writeHead(401, { "content-type": "application/json" });
    return res.end(JSON.stringify({ message: "unauthorised" }));
  }
  const send = (body) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (/\\/rest\\/api\\/1\\.0\\/projects\\/IA\\/repos\\/ai-pipeline-gui\\/pull-requests\\/79$/.test(req.url)) {
    return send({
      id: 79,
      state: "MERGED",
      fromRef: { displayId: "feature/the-change", latestCommit: head },
      toRef: { displayId: "main", latestCommit: parent },
      links: { self: [{ href: "https://git.sefl.com/projects/IA/repos/ai-pipeline-gui/pull-requests/79" }] },
    });
  }
  if (/\\/pull-requests\\/79\\/changes\\?/.test(req.url)) {
    return send({ isLastPage: true, values: files.map((p) => ({ type: "MODIFY", path: { toString: p } })) });
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ message: "not found" }));
});
server.listen(0, "127.0.0.1", () => console.log("PORT " + server.address().port));
`,
      "utf8",
    );
    child = spawn(process.execPath, [standin], {
      env: {
        ...process.env,
        WAG_BB_FILES: JSON.stringify(files),
        WAG_BB_HEAD: box.tip,
        WAG_BB_PARENT: mergeParent,
        WAG_BB_TOKEN: "test-token-not-a-secret",
        WAG_BB_LOG: log,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const port = await new Promise((resolve, reject) => {
      let buffer = "";
      const timer = setTimeout(() => reject(new Error("the Bitbucket stand-in did not print its port")), 20000);
      child.stdout.on("data", (chunk) => {
        buffer += String(chunk);
        const hit = /PORT (\d+)/.exec(buffer);
        if (hit) {
          clearTimeout(timer);
          resolve(Number(hit[1]));
        }
      });
      child.on("exit", (code) => reject(new Error(`the Bitbucket stand-in exited with ${code} before listening`)));
    });
    const stateDir = path.join(box.dir, "state");
    const read = verifyLanding({
      repo: box.repo,
      pr: 79,
      stateDir,
      phase: "post",
      fetch: true,
      prSource: "bitbucket",
      repoKey: "IA/ai-pipeline-gui",
      bitbucket: { project: "IA", slug: "ai-pipeline-gui", token: "test-token-not-a-secret", baseUrl: `http://127.0.0.1:${port}` },
    });
    assert.equal(read.code, 0, `the Bitbucket PR must be read and proved: ${read.error || JSON.stringify(read.receipt && read.receipt.reds)}`);
    assert.equal(read.receipt.source, "bitbucket");
    assert.equal(read.receipt.repo, "IA/ai-pipeline-gui");
    assert.equal(read.receipt.state, "MERGED");
    assert.equal(read.receipt.merge_commit, merge, "the merge commit is the one the subject names");
    assert.equal(read.receipt.merge_commit_from, "merge subject on the base");
    assert.equal(read.receipt.counts.files_ok, files.length - 1, "every touched path that is content came from /changes");
    assert.equal(read.receipt.counts.files_excluded, 1, "package.json is the landing's own file (row 1573)");
    assert.match(String(read.path).replace(/\\/g, "/"), /landing-receipts\/pr-79-ia-ai-pipeline-gui\.json$/);
    // THE CREDENTIAL WAS A BEARER HEADER on every REST read, and the stand-in refused anything else.
    const hits = readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
    assert.ok(hits.length >= 2, `the PR record and its changes were both read: ${hits.join(" | ")}`);
    assert.ok(hits.every((hit) => hit.endsWith("Bearer test-token-not-a-secret")), hits.join(" | "));
  } finally {
    if (child) child.kill();
    box.done();
  }
});

test("the --pr-json recipe in --help is the shape the tool actually reads", () => {
  const help = USAGE.join("\n");
  for (const field of ["--pr-json", "\"number\"", "\"state\"", "\"mergeCommit\"", "\"baseRefName\"", "\"headRefName\"", "\"headRefOid\"", "\"files\"", "BITBUCKET_SEFL_TOKEN", "--repo-key", ".landing-version.json"]) {
    assert.ok(help.includes(field), `--help documents ${field}`);
  }
  // AND IT IS THE PRINTED --help, not only the array the CLI prints from (row 1571): a recipe that sits in a comment
  // above USAGE is invisible to the reader who runs the command, which is where a reader looks for it.
  const printed = execFileSync(process.execPath, [path.join(ROOT, "tools", "verify-landing.mjs"), "--help"], { encoding: "utf8" });
  for (const field of ["--pr-json <file>", "\"number\"", "\"state\"", "\"mergeCommit\"", "\"headRefName\"", "\"headRefOid\"", "\"files\"", PR_JSON_FIELDS]) {
    assert.ok(printed.includes(field), `--help prints ${field}`);
  }
  // The documented field set, in the documented alternate shapes (a bare sha, bare path strings, an explicit repo).
  const sha = "a".repeat(40);
  const record = normalisePr({ number: "79", state: "merged", mergeCommit: sha, files: ["docs/reports/a.html"], repo: "IA/ai-pipeline-gui" });
  assert.equal(record.number, 79);
  assert.equal(record.merged, true);
  assert.equal(record.mergeCommit, sha);
  assert.deepEqual(record.files, ["docs/reports/a.html"]);
  assert.equal(record.repo, "IA/ai-pipeline-gui");
  // A gh-style object mergeCommit is read too, and a Bitbucket URL alone names the repository.
  const gh = normalisePr({ number: 79, state: "MERGED", mergeCommit: { oid: sha }, url: "https://git.sefl.com/projects/IA/repos/ai-development-factory/pull-requests/79" });
  assert.equal(gh.mergeCommit, sha);
  assert.equal(gh.repo, "IA/ai-development-factory");
});

/** The lines the CLI prints for a receipt: the mode has to reach the reader, not only the JSON. */
const reqLines = (result) => receiptLines(result).join("\n");

// ---------- the door, booted the way test/queue-edit-door.test.js boots it ----------

async function doorPanel(t, receiptsStateDir) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-verify-door-"));
  const assistantFile = path.join(dir, "assistant.json");
  writeFileSync(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  // The receipts the door reads live beside this panel's own store (`path.dirname(jobsFile)`), which is the same rule
  // lib/assistant/queue-ops.js uses in production. The fixture's receipts are copied into that directory, so the door
  // reads a receipt the verifier really wrote, never a hand-built object.
  const source = path.join(receiptsStateDir, "landing-receipts");
  const target = path.join(dir, "landing-receipts");
  mkdirSync(target, { recursive: true });
  for (const name of readdirSync(source)) copyFileSync(path.join(source, name), path.join(target, name));
  const sent = [];
  const routes = createQueueRoutes({
    assistant,
    config: { token: "queue-token" },
    sendJson: (res, status, payload) => sent.push({ status, payload }),
    readBody: async (req) => JSON.parse(req.bodyText ?? "{}"),
    authorised: (req, token) => req.headers?.["x-panel-token"] === token,
  });
  const call = async (body) => {
    const url = new URL("http://127.0.0.1/api/assistant/queue");
    const req = { method: "POST", url: url.pathname, headers: { "x-panel-token": "queue-token" }, bodyText: JSON.stringify(body) };
    assert.equal(await routes(req, {}, "/api/assistant/queue", url), true);
    return sent.at(-1);
  };
  const row = (id) => JSON.parse(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8")).tasks.find((t) => Number(t.id) === Number(id));
  const add = (payload) => assistant.queueMutate("assistant-1", "add", payload, { by: "reader" }).task;
  return { assistant, call, row, add };
}

// ---------- bug 21: a legitimate rebase under a parallel landing (queue row 1631) ----------
//
// THE SHAPE, WITHOUT RACING TWO REAL LANDINGS. A branch's pre-flight proves its content on the base as it reads. A
// PARALLEL landing then moves that base, the branch is rebased onto the moved base (required_linear_history rewrites
// the sha), and the merge carries BOTH changes. The receipt must read the rebase as a rebase - the same diff on a new
// base - and never as content the landing lost. The three cases below are the three answers it owes:
//   1. the parallel landing touched OTHER files: GREEN, every compared blob identical, quoted;
//   2. it touched the SAME file: the whole-file blobs differ, so the receipt proves the PR's own change by applying
//      it onto the merge parent, reads GREEN, and NAMES the file and the landing;
//   3. the same file and the PR's own change really is missing: RED, naming the file and the landing.
// And the fourth: the pre-flight's commit is a THROWAWAY rebase, so git may collect it; a receipt that reds because a
// remembered sha was pruned is a receipt that reds on real history.

test("a parallel landing on an UNRELATED file cannot red a rebased landing, and the blob comparison is quoted (bug 21)", { timeout: 240000 }, () => {
  const box = fixture({ name: "bug21-other" });
  try {
    const stateDir = path.join(box.dir, "state");
    const pre = run(box, box.prJson(TOUCHED, null), stateDir, "pre");
    assert.equal(pre.code, 0, `the pre-flight must be green: ${JSON.stringify(pre.receipt && pre.receipt.reds)}`);
    assert.ok(pre.receipt.verified_blobs && /^[0-9a-f]{40,64}$/.test(String(pre.receipt.verified_blobs["lib/thing.js"])), "the pre-flight records the blob it verified for every touched file");

    const parallel = box.mainMove("lib/other.js", "export const other = 'o2 by the parallel landing';\n");
    assert.notEqual(parallel, box.tip, "the parallel landing is a real commit on main");
    const rebased = box.rebasePr();
    assert.notEqual(rebased, box.tip, "the rebase REWROTE the branch tip, as a linear-history base requires");
    const merge = box.landRebased();
    assert.equal(merge, rebased, "a linear-history landing fast-forwards main to the rebased commit");

    const post = run(box, box.prJson(TOUCHED, merge, { head: rebased }), stateDir, "post");
    assert.equal(post.code, 0, `a parallel landing on an unrelated file is not a failure: ${JSON.stringify(post.receipt && post.receipt.reds)}`);
    // THE BLOB COMPARISON, QUOTED: each touched file's verified blob IS the blob the merge carries, and the file the
    // parallel landing touched is not one of the PR's, so it is not judged at all.
    for (const f of post.receipt.files.filter((one) => !one.excluded)) {
      assert.equal(f.tip, f.merge, `${f.path} is blob ${String(f.tip).slice(0, 7)} at the merge commit and at the tested content`);
    }
    assert.deepEqual(post.receipt.files.map((one) => one.path), TOUCHED, "the parallel landing's own file is never judged");
    assert.equal(post.receipt.verified_blobs["lib/thing.js"], pre.receipt.verified_blobs["lib/thing.js"], "the verified blobs are content shas, carried from the pre-flight");
    assert.equal(post.receipt.compare.verified, "the blobs an earlier receipt verified");
    assert.equal(post.receipt.counts.files_resolved, 0, "nothing needed the parallel proof");
    assert.match(reqLines(post), /every compared touched blob matches the tested commit/);
  } finally {
    box.done();
  }
});

test("a parallel landing on a TOUCHED file is proved by applying the PR's own change, read GREEN, and NAMED (bug 21)", { timeout: 240000 }, () => {
  const base = "export const one = 1;\nexport const two = 2;\nexport const three = 3;\n";
  const box = fixture({
    name: "bug21-same",
    baseFiles: { "lib/shared.js": base },
    extraFiles: { "lib/shared.js": base.replace("one = 1", "one = 10") },
  });
  const files = [...TOUCHED, "lib/shared.js"];
  try {
    const stateDir = path.join(box.dir, "state");
    const pre = run(box, box.prJson(files, null), stateDir, "pre");
    assert.equal(pre.code, 0, JSON.stringify(pre.receipt && pre.receipt.reds));

    // THE SAME FILE, DIFFERENT LINES: main appends a fourth line, the branch changes the first, so the rebase replays
    // cleanly and the merge legitimately carries both.
    const parallel = box.mainMove("lib/shared.js", `${base}export const four = 4;\n`);
    const rebased = box.rebasePr();
    const merge = box.landRebased();
    const post = run(box, box.prJson(files, merge, { head: rebased }), stateDir, "post");
    assert.equal(post.code, 0, `the PR's change is intact, so this is not a red landing: ${JSON.stringify(post.receipt && post.receipt.reds)}`);

    const f = post.receipt.files.find((one) => one.path === "lib/shared.js");
    assert.notEqual(f.tip, f.merge, "the whole-file blobs really differ - the parallel landing's bytes are in the merge");
    assert.equal(f.ok, true, "the file is proved, not red");
    assert.ok(f.resolved, "the receipt says HOW it was proved");
    assert.match(String(f.resolved.how), /three-way apply/);
    assert.equal(f.parallel.length, 1, "the receipt names the landing that touched the same file");
    assert.equal(f.parallel[0].sha, parallel);
    assert.match(String(f.parallel[0].subject), /a parallel landing/);
    assert.equal(post.receipt.counts.files_resolved, 1);
    // AND THE READER IS TOLD, NOT LEFT TO INFER IT: the line names the file and the landing, and says the PR's own
    // change is present.
    const said = reqLines(post);
    assert.match(said, /parallel - lib\/shared\.js: commit [0-9a-f]{7} \("a parallel landing"\)/);
    assert.ok(said.includes(parallel.slice(0, 7)), "the landing's sha is quoted");
    assert.match(said, /the PR's own change to it is present/);
    assert.match(said, /1 file resolved over a parallel landing/);
  } finally {
    box.done();
  }
});

test("a parallel landing plus a dropped change is RED naming the file AND the landing, never a bare RED (bug 21)", { timeout: 240000 }, () => {
  const base = "export const one = 1;\nexport const two = 2;\n";
  const box = fixture({
    name: "bug21-drop",
    baseFiles: { "lib/shared.js": base },
    extraFiles: { "lib/shared.js": base.replace("one = 1", "one = 10") },
  });
  const files = [...TOUCHED, "lib/shared.js"];
  try {
    const stateDir = path.join(box.dir, "state");
    const pre = run(box, box.prJson(files, null), stateDir, "pre");
    assert.equal(pre.code, 0, JSON.stringify(pre.receipt && pre.receipt.reds));

    // The same line, changed on both sides, then a merge that resolves it to main's side: the landing did not carry
    // the PR's own change, and the parallel landing is why the whole-file blob differs.
    const parallel = box.mainMove("lib/shared.js", base.replace("one = 1", "one = 99"));
    git(box.repo, "checkout", "-q", "main");
    git(box.repo, "merge", "-q", "--no-ff", "-X", "ours", "pr", "-m", "Merge pull request #4242");
    const merge = git(box.repo, "rev-parse", "HEAD");
    git(box.repo, "tag", "-a", "v1.1.0", "-m", "v1.1.0");
    git(box.repo, "push", "-q", "origin", "main:main", "--tags");
    git(box.repo, "fetch", "-q", "origin");

    const post = run(box, box.prJson(files, merge), stateDir, "post");
    assert.equal(post.code, 1, "content the merge dropped is still a red landing");
    const red = post.receipt.reds.filter((one) => one.kind === "blob");
    assert.equal(red.length, 1, "exactly the file that genuinely differs");
    assert.equal(red[0].path, "lib/shared.js");
    assert.match(red[0].message, /lib\/shared\.js is blob [0-9a-f]{7} at the merge commit [0-9a-f]{7}/);
    assert.ok(red[0].message.includes(parallel.slice(0, 7)), `the RED names the landing that touched the same file: ${red[0].message}`);
    assert.match(red[0].message, /parallel landing/);
    assert.match(red[0].message, /this landing's own change to it is not what the merge carries/);
    const f = post.receipt.files.find((one) => one.path === "lib/shared.js");
    assert.equal(f.ok, false);
    assert.equal(f.parallel[0].sha, parallel);
  } finally {
    box.done();
  }
});

test("the verified blobs outlive the throwaway rebase: a clone without it cannot red a real landing (bug 21)", { timeout: 240000 }, () => {
  const box = fixture({ name: "bug21-clone" });
  const fresh = path.join(box.dir, "fresh");
  try {
    const stateDir = path.join(box.dir, "state");
    // THE BASE MOVES FIRST, so the pre-flight's rebase is a real replay and not a no-op: its commit exists nowhere
    // but this clone.
    box.mainMove("lib/other.js", "export const other = 'o2 by the parallel landing';\n");
    const pre = run(box, box.prJson(TOUCHED, null), stateDir, "pre");
    assert.equal(pre.code, 0, JSON.stringify(pre.receipt && pre.receipt.reds));
    const tested = pre.receipt.tested_sha;
    assert.ok(tested && tested.length >= 40, "the tested sha is recorded");
    assert.notEqual(tested, box.tip, "the tested commit is the throwaway rebase, not the branch tip");
    const merge = box.land();
    // THE PRE-FLIGHT'S REBASE IS NEVER PUSHED. A second clone of the same origin carries main, the branch and the
    // merge - and NOT the throwaway commit. This is the shape that reds on real history: a proof that reads the
    // tested commit's blobs back by sha has nothing to read in a clone that never had it.
    git(box.dir, "clone", "-q", box.origin, fresh);
    const gone = spawnSync("git", ["-C", fresh, "cat-file", "-e", `${tested}^{commit}`]);
    assert.notEqual(gone.status, 0, "the fresh clone does not have the throwaway rebase");

    const post = verifyLanding({ repo: fresh, prJson: box.prJson(TOUCHED, merge), stateDir, fetch: true, timeoutS: 90, budgetS: 300, row: 1576, phase: "post" });
    assert.equal(post.code, 0, `a receipt that reds because a remembered sha is absent is the defect: ${JSON.stringify(post.receipt && post.receipt.reds)}`);
    for (const f of post.receipt.files.filter((one) => !one.excluded)) assert.equal(f.tip, f.merge, `${f.path} is proved by its verified blob, not by a commit the clone lacks`);
    assert.equal(post.receipt.verified_blobs["lib/thing.js"], pre.receipt.verified_blobs["lib/thing.js"]);
    assert.equal(post.receipt.compare.verified, "the blobs an earlier receipt verified");
    assert.equal(post.receipt.compare.tip, tested, "the receipt still names the tested commit, and says whether it could be read");
    assert.equal(post.receipt.compare.tip_exists, false);
  } finally {
    box.done();
  }
});
