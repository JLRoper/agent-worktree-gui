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
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { doneReceiptRefusal, namedPr, readReceipt } from "../lib/landing-receipt.js";
import {
  fileVerdict,
  isTestFile,
  judgeReports,
  landingReceiptStep,
  landingVerdict,
  parseTestCounts,
  reusableTests,
  testKey,
  verifyLanding,
} from "../tools/verify-landing.mjs";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

const PR_NUMBER = 4242;

// ---------- the pure half ----------

test("a blob verdict is sha equality, and absence is a value on both sides", () => {
  assert.equal(fileVerdict({ path: "a.js", tip: "1111111", main: "1111111" }).ok, true);
  assert.equal(fileVerdict({ path: "a.js", tip: "1111111", main: "2222222" }).ok, false);
  assert.equal(fileVerdict({ path: "gone.js", tip: null, main: null }).ok, true, "a file the change deleted is proved by both sides lacking it");
  assert.equal(fileVerdict({ path: "gone.js", tip: null, main: "2222222" }).ok, false, "main still carrying a file the change deleted is red");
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
  assert.match(blobby.reds[0].message, /lib\/a\.js is blob 2222222 on origin\/main/);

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

test("a row names a PR in three shapes, and a bare row number is not one", () => {
  assert.deepEqual(namedPr({ reviewPr: "owner/repo#77" }), { pr: 77, from: "reviewPr", ref: "owner/repo#77" });
  assert.equal(namedPr({ selfLanded: { pr: 78, state: "MERGED" } }).pr, 78);
  assert.equal(namedPr({ detail: "LANDED: PR #79 MERGED at version 3.4.0" }).pr, 79);
  assert.equal(namedPr({ reason: "behind row #1576 and #1580" }), null, "a bare hash on this board is a queue row, not a PR");
  assert.equal(namedPr({ title: "no pull request here" }), null);
});

test("the done needs a green POST-merge receipt, a pre-flight alone is not enough, and the reader is never blocked", () => {
  const row = { id: 1576, title: "LANDING: build the verifier", detail: "PR #4242 MERGED at 3.52.0" };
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

test("a test file is a test file wherever it sits under test/", () => {
  assert.equal(isTestFile("test/a.test.js"), true);
  assert.equal(isTestFile("test/e2e/a.spec.mjs"), true);
  assert.equal(isTestFile("test/helpers/a.js"), false);
  assert.equal(isTestFile("lib/a.test.js"), false);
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
function fixture({ name, testBody = "assert.equal(1, 1)" }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wag-verify-${name}-`));
  const origin = path.join(dir, "origin.git");
  const repo = path.join(dir, "repo");
  git(dir, "init", "-q", "--bare", origin);
  git(dir, "init", "-q", repo);
  configureRepo(repo);
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    writeFileSync(path.join(repo, rel), text, "utf8");
  };
  const page = (version) => `<!doctype html><html><head><meta name="landing-version" content="${version}"><title>fixture</title></head><body>fixture</body></html>\n`;
  write("package.json", `${JSON.stringify({ name: "fixture", version: "1.0.0", type: "module" }, null, 2)}\n`);
  write("test/pass.test.js", "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('one', () => assert.equal(1, 1));\n");
  write("lib/thing.js", "export const thing = 'v1';\n");
  write("docs/reports/fixture-page.html", page("1.0.0"));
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
  write("package.json", `${JSON.stringify({ name: "fixture", version: "1.1.0", type: "module" }, null, 2)}\n`);
  write("docs/reports/fixture-page.html", page("1.1.0"));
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
    land({ tag = "v1.1.0" } = {}) {
      git(repo, "checkout", "-q", "main");
      git(repo, "merge", "-q", "--no-ff", "pr", "-m", `Merge pull request #${PR_NUMBER}`);
      const merge = git(repo, "rev-parse", "HEAD");
      if (tag) git(repo, "tag", "-a", tag, "-m", tag);
      git(repo, "push", "-q", "origin", "main:main", ...(tag ? ["--tags"] : []));
      git(repo, "fetch", "-q", "origin");
      return merge;
    },
    prJson(files, mergeCommit) {
      const file = path.join(dir, `pr-${PR_NUMBER}.json`);
      writeFileSync(
        file,
        JSON.stringify(
          {
            number: PR_NUMBER,
            url: "https://example.invalid/pull/4242",
            state: "MERGED",
            mergeCommit: { oid: mergeCommit },
            baseRefName: "main",
            headRefName: "pr",
            headRefOid: tip,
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
const run = (box, record, stateDir, phase) =>
  verifyLanding({ repo: box.repo, prJson: record, stateDir, fetch: true, timeoutS: 90, budgetS: 300, row: 1576, phase });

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
    assert.equal(post.receipt.counts.files_ok, TOUCHED.length, "every touched blob matches the tested commit");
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
    const row = panel.add({ title: "LANDING: the clean one", detail: `PR #${PR_NUMBER} MERGED at 1.1.0` });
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
    const row = panel.add({ title: "LANDING: the planted red", detail: `PR #${PR_NUMBER} MERGED at 1.1.0` });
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

    const other = panel.add({ title: "LANDING: another PR", detail: "PR #5150 MERGED" });
    const byReader = await panel.call({ assistantId: "assistant-1", action: "state", id: other.id, state: "done", by: "reader", reason: "closing by hand" });
    assert.equal(byReader.status, 200, `the reader is never blocked, got ${byReader.status} ${JSON.stringify(byReader.payload)}`);
    assert.equal(panel.row(other.id).state, "done");

    const third = panel.add({ title: "LANDING: no receipt at all", detail: "PR #5151 MERGED" });
    const refused = await panel.call({ assistantId: "assistant-1", action: "state", id: third.id, state: "done", by: "assistant-3", reason: "claiming" });
    assert.equal(refused.status, 400);
    assert.match(String(refused.payload.error), /no landing receipt/);
    assert.match(String(refused.payload.error), /npm run verify:landing -- 5151/);
  } finally {
    box.done();
  }
});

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
