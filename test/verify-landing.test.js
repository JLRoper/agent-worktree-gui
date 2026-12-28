// THE RECEIPT, PINNED WHERE IT DECIDES (queue row 1576).
//
// Two halves, the same split test/land-pr.test.js and test/land-pr-repo.test.js take. The DECISIONS are pure -
// `fileVerdict`, `parseTestCounts`, `landingVerdict`, `namedPr`, `doneReceiptRefusal` - and are pinned here without a
// repository, without a network and without a panel. The REPOSITORY half builds a real origin, a real branch and a
// real merge, and runs tools/verify-landing.mjs against it through `verifyLanding`, because the claims this row is
// about are claims a diff summary cannot answer: a blob on main, a test run at main, a receipt file the queue reads.
//
// The four shapes the row names, in the order they appear below:
//   1. a planted red - a touched test that fails at main - is a RED receipt and exit 1, and the queue's done is
//      REFUSED with the command to run;
//   2. a clean landing is a GREEN receipt and exit 0, and the done is allowed;
//   3. a row that names no pull request closes untouched;
//   4. a receipt whose merge commit does not carry a touched blob is RED even though its test passes.
//
// Plus the runtime promise: a PR that touches NO test file cuts no worktree, and the tool leaves none behind.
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
  verifyLanding,
} from "../tools/verify-landing.mjs";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

const PR_NUMBER = 4242;

// ---------- the pure half ----------

test("a blob verdict is sha equality, and absence is a value on both sides", () => {
  assert.equal(fileVerdict({ path: "a.js", tip: "1111111", main: "1111111" }).ok, true);
  assert.equal(fileVerdict({ path: "a.js", tip: "1111111", main: "2222222" }).ok, false);
  assert.equal(fileVerdict({ path: "gone.js", tip: null, main: null }).ok, true, "a file the PR deleted is proved by both sides lacking it");
  assert.equal(fileVerdict({ path: "gone.js", tip: null, main: "2222222" }).ok, false, "main still carrying a file the PR deleted is red");
});

test("the counts are read from TAP and from the spec reporter, and a number the output lacks is null", () => {
  const tap = parseTestCounts("# tests 7\n# pass 6\n# fail 1\n");
  assert.deepEqual([tap.tests, tap.pass, tap.fail], [7, 6, 1]);
  const spec = parseTestCounts("\u2139 tests 3\n\u2139 pass 3\n\u2139 fail 0\n");
  assert.deepEqual([spec.tests, spec.pass, spec.fail], [3, 3, 0]);
  const none = parseTestCounts("no summary here");
  assert.deepEqual([none.tests, none.pass, none.fail], [null, null, null]);
});

test("the verdict is red for every part of a landing, and names the file or the test", () => {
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
  assert.match(redTest.reds[0].message, /test\/x\.test\.js FAILS at origin\/main \(5 pass, 1 fail\)/);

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

test("a row names a PR in three shapes, and a bare row number is not one", () => {
  assert.deepEqual(namedPr({ reviewPr: "owner/repo#77" }), { pr: 77, from: "reviewPr", ref: "owner/repo#77" });
  assert.equal(namedPr({ selfLanded: { pr: 78, state: "MERGED" } }).pr, 78);
  assert.equal(namedPr({ detail: "LANDED: PR #79 MERGED at version 3.4.0" }).pr, 79);
  assert.equal(namedPr({ reason: "behind row #1576 and #1580" }), null, "a bare hash on this board is a queue row, not a PR");
  assert.equal(namedPr({ title: "no pull request here" }), null);
});

test("the done is refused without a green receipt, the reader is never blocked, and a row with no PR is untouched", () => {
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
    receipts: [{ pr: 4242, ok: false, reds: [{ kind: "test", path: "test/x.test.js", message: "test/x.test.js FAILS at origin/main (5 pass, 1 fail)" }] }],
  });
  assert.equal(red.ok, false);
  assert.match(red.error, /its landing receipt is RED/);
  assert.match(red.error, /test\/x\.test\.js FAILS at origin\/main/);
  assert.match(red.error, /npm run verify:landing -- 4242/);

  assert.equal(doneReceiptRefusal({ row, by: "assistant-3", receipts: [{ pr: 4242, ok: true, reds: [] }] }), null, "a green receipt lets the done through");
  // A row whose prose never says PR, but whose id was stamped on a receipt, is still judged: the receipt is the claim.
  const stamped = doneReceiptRefusal({ row: { id: 12, title: "landing work" }, by: "assistant-3", receipts: [{ pr: 91, row: 12, ok: false, reds: [{ message: "lib/a.js is not on main" }] }] });
  assert.equal(stamped.ok, false);
  assert.match(stamped.error, /PR #91/);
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
  const step = landingReceiptStep({ repo: path.join(os.tmpdir(), "wag-no-such-repo-1576"), pr: 1, fetch: false });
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

test("a clean landing is a GREEN receipt, exit 0, with the touched test run at main", { timeout: 240000 }, () => {
  const box = fixture({ name: "green" });
  try {
    const merge = box.land();
    const stateDir = path.join(box.dir, "state");
    const result = verifyLanding({ repo: box.repo, prJson: box.prJson(TOUCHED, merge), stateDir, fetch: true, timeoutS: 60, budgetS: 180, row: 1576 });
    assert.equal(result.code, 0, `expected green, got: ${JSON.stringify(result.receipt && result.receipt.reds)}`);
    assert.equal(result.receipt.ok, true);
    assert.equal(result.receipt.merge_commit, merge);
    assert.equal(result.receipt.row, 1576);
    assert.equal(result.receipt.counts.files_ok, TOUCHED.length, "every touched blob is identical on main");
    assert.equal(result.receipt.counts.tests, 1, "the touched test file was run");
    assert.equal(result.receipt.tests[0].pass, 1);
    assert.equal(result.receipt.tests[0].fail, 0);
    assert.equal(result.receipt.reports.judged, true, "the touched page was judged by the report rule");
    assert.equal(result.receipt.reports.ok, true);
    const stored = readReceipt(stateDir, PR_NUMBER);
    assert.equal(stored.ok, true, "the receipt is on disk where the queue reads it");
    assert.equal(box.worktrees(), 1, "the clean worktree of main was removed");
  } finally {
    box.done();
  }
});

test("a planted red - one touched test that fails at main - is a RED receipt and exit 1, and the queue REFUSES the done", { timeout: 240000 }, async (t) => {
  const box = fixture({ name: "red", testBody: "assert.equal(2, 1)" });
  try {
    const merge = box.land();
    const stateDir = path.join(box.dir, "state");
    const result = verifyLanding({ repo: box.repo, prJson: box.prJson(TOUCHED, merge), stateDir, fetch: true, timeoutS: 60, budgetS: 180 });
    assert.equal(result.code, 1, "a red receipt exits 1");
    assert.equal(result.receipt.ok, false);
    const testRed = result.receipt.reds.filter((r) => r.kind === "test");
    assert.equal(testRed.length, 1, "the red names the test that failed");
    assert.match(testRed[0].message, /test\/new\.test\.js FAILS at origin\/main/);
    assert.match(testRed[0].message, /1 fail/);
    assert.equal(readReceipt(stateDir, PR_NUMBER).ok, false);

    // THE DOOR. A row that names this PR, closed by an assistant, is refused - on the receipt this run just wrote.
    const panel = await doorPanel(t, stateDir);
    const row = panel.add({ title: "LANDING: the planted red", detail: `PR #${PR_NUMBER} MERGED at 1.1.0` });
    const refused = await panel.call({ assistantId: "assistant-1", action: "state", id: row.id, state: "done", by: "assistant-3", reason: "landed" });
    assert.equal(refused.status, 400, `the done must be refused, got ${refused.status} ${JSON.stringify(refused.payload)}`);
    assert.match(String(refused.payload.error), /landing receipt is RED/);
    assert.match(String(refused.payload.error), /test\/new\.test\.js FAILS at origin\/main/);
    assert.match(String(refused.payload.error), new RegExp(`npm run verify:landing -- ${PR_NUMBER}`));
    assert.notEqual(panel.row(row.id).state, "done", "the row on disk did not move");
  } finally {
    box.done();
  }
});

test("a receipt whose merge commit does not carry a touched blob is RED even though the test passes", { timeout: 240000 }, () => {
  const box = fixture({ name: "blob" });
  try {
    box.land();
    // The landing that "carried" the PR did not take lib/thing.js: main is put back to the base's file while the test
    // the PR adds is still there and still passes. That is the shape of a merge that dropped a file.
    box.write("lib/thing.js", "export const thing = 'v1';\n");
    const merge = box.commit("a landing that did not carry lib/thing.js");
    const stateDir = path.join(box.dir, "state");
    const result = verifyLanding({ repo: box.repo, prJson: box.prJson(TOUCHED, merge), stateDir, fetch: true, timeoutS: 60, budgetS: 180 });
    assert.equal(result.code, 1);
    assert.equal(result.receipt.ok, false);
    const blobRed = result.receipt.reds.filter((r) => r.kind === "blob");
    assert.equal(blobRed.length, 1, "exactly the one file the merge dropped is red");
    assert.match(blobRed[0].message, /lib\/thing\.js is/);
    assert.equal(result.receipt.tests[0].ok, true, "the test passes at main - the receipt is red on the blob alone");
    assert.equal(result.receipt.reds.filter((r) => r.kind === "test").length, 0);
  } finally {
    box.done();
  }
});

test("a PR that touches no test file cuts no worktree, and a row that names no PR closes untouched", { timeout: 240000 }, async (t) => {
  const box = fixture({ name: "notest" });
  try {
    const merge = box.land();
    const before = box.worktrees();
    const stateDir = path.join(box.dir, "state");
    const files = ["docs/reports/fixture-page.html", "lib/thing.js", "package.json"];
    const result = verifyLanding({ repo: box.repo, prJson: box.prJson(files, merge), stateDir, fetch: true, timeoutS: 60, budgetS: 180 });
    assert.equal(result.code, 0);
    assert.equal(result.receipt.counts.tests, 0, "no test file was touched, so none was run");
    assert.equal(box.worktrees(), before, "no worktree was made to run nothing");

    const panel = await doorPanel(t, stateDir);
    const research = panel.add({ title: "research: read the reaper", detail: "answered; there is nothing to land and no pull request" });
    const closed = await panel.call({ assistantId: "assistant-1", action: "state", id: research.id, state: "done", by: "assistant-3", reason: "answered, nothing landed" });
    assert.equal(closed.status, 200, `a row with no PR must close, got ${closed.status} ${JSON.stringify(closed.payload)}`);
    assert.equal(panel.row(research.id).state, "done");
  } finally {
    box.done();
  }
});

test("the done is allowed on a green receipt and re-allowed for the reader with none", { timeout: 240000 }, async (t) => {
  const box = fixture({ name: "door" });
  try {
    const merge = box.land();
    const stateDir = path.join(box.dir, "state");
    const result = verifyLanding({ repo: box.repo, prJson: box.prJson(TOUCHED, merge), stateDir, fetch: true, timeoutS: 60, budgetS: 180 });
    assert.equal(result.code, 0);

    const panel = await doorPanel(t, stateDir);
    const row = panel.add({ title: "LANDING: the clean one", detail: `PR #${PR_NUMBER} MERGED at 1.1.0` });
    const allowed = await panel.call({ assistantId: "assistant-1", action: "state", id: row.id, state: "done", by: "assistant-3", reason: "green receipt" });
    assert.equal(allowed.status, 200, `a green receipt lets the done through, got ${allowed.status} ${JSON.stringify(allowed.payload)}`);
    assert.equal(panel.row(row.id).state, "done");

    // The reader's own press is never blocked, even with no receipt at all for a different PR.
    const other = panel.add({ title: "LANDING: the reader closes it", detail: "PR #5150 MERGED" });
    const byReader = await panel.call({ assistantId: "assistant-1", action: "state", id: other.id, state: "done", by: "reader", reason: "closing by hand" });
    assert.equal(byReader.status, 200, `the reader is never blocked, got ${byReader.status} ${JSON.stringify(byReader.payload)}`);
    assert.equal(panel.row(other.id).state, "done");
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
