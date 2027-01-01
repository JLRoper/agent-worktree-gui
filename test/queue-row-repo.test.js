// THE ROW THAT COULD NOT NAME ITS OWN REPOSITORY, AND THE CLOSE THAT HAD NO STATE (queue row 1812).
//
// MEASURED, closing row 1807 on 2027-01-01: the done gate refused it for MISSING LANDING EVIDENCE (correct - no
// reviewPr was recorded), and then the edit that recorded one refused a BARE number: `the reviewPr 1874 is a bare
// pull request number, and this row's tree names no repository to read it in`. Both refusals are right, and together
// they name the wedge: the panel KNOWS which project a cut names, and the row records it nowhere a validator can
// read, so a manager closing a row has to remember the remote by heart - and a row whose tree is gone can never
// answer at all.
//
// WHAT THIS FILE PINS, in the order the brief asks for:
//
//   1. a row with no repository STILL refuses a bare number, and the refusal is the one that says so (kept, not
//      loosened - it caught a real silent failure the hour this row was filed);
//   2. a row CUT with its repository records it, and a bare number resolves against the record once the tree is gone -
//      the panel's own knowledge of the project, not the author's memory of a remote;
//   3. a row whose PR was closed and rebuilt reaches done on its documented evidence: `supersededBy` stated as
//      `<owner>/<repo>#<n>`, judged by the same green post-merge receipt rule as any landing - and REFUSED without
//      one, which is the half that must not be lost when the field learns a second spelling;
//   4. a row that names a CLOSED PR with no evidence of why is still refused, quoting that PR's own red;
//   5. a row that names no landing at all still closes untouched (the missing-evidence refusal is not loosened).
//
// The gate is pure, so 1, 3, 4 and 5 are pinned without a panel; the route proof drives the real
// `POST /api/assistant/queue` door for the repository the cut records and for the close, because a door that answers
// 200 over a write that never happened is this board's oldest defect.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { doneReceiptRefusal, repoKeyOfTree, supersededPrOf, writeReceipt } from "../lib/landing-receipt.js";
import { EDIT_FIELDS, editTask, resolveReviewPr, resolveSupersededBy } from "../lib/assistant/queue.js";

const REPO = "JLRoper/agent-worktree-gui";
const MERGED_AT = "3".repeat(40);
const TESTED_AT = "4".repeat(40);
const CLOSED = 1831;
const LANDED = 1832;

const greenPost = (pr, extra = {}) => ({
  schema: "landing-receipt/2",
  pr,
  phase: "post",
  ok: true,
  at: "2027-01-01T16:40:00.000Z",
  tested_sha: TESTED_AT,
  merge_commit: MERGED_AT,
  reds: [],
  ...extra,
});
const closedRed = (pr, message, extra = {}) => ({
  schema: "landing-receipt/2",
  pr,
  phase: "pre",
  ok: false,
  at: "2027-01-01T16:10:00.000Z",
  tested_sha: null,
  merge_commit: null,
  reds: [{ kind: "rebase", path: null, message }],
  ...extra,
});
const REBASE_RED =
  "the branch does not rebase cleanly onto origin/main over docs/reports/landing-scratch-before-after-2026-12-31.html - rebase the branch and run this again";

const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15000, windowsHide: true });

// ---- 1. THE REFUSAL THAT STAYS (queue row 1812, and row 1749 before it) --------------------------------------

test("a row with no repository still refuses a bare reviewPr number, by name", () => {
  const refused = resolveReviewPr(1874, { repo: null });
  assert.equal(refused.ok, false, "a number the row cannot place is refused, not stored");
  assert.match(refused.error, /bare pull request number/, "the sentence names the shape it was sent");
  assert.match(refused.error, /names no repository to read it in/, "and the fact the row is missing");
  assert.match(refused.error, /send <owner>\/<repo>#1874/, "and the spelling that would be accepted");
  assert.match(refused.error, /the edit wrote nothing/, "an edit that wrote nothing says so");
  // The same number WITH a repository is accepted, which is what makes the refusal about the row and not about the
  // number: nothing here is a ban on bare numbers.
  assert.deepEqual(resolveReviewPr(1874, { repo: REPO }), { ok: true, ref: `${REPO}#1874` });
});

// ---- 2. THE REPOSITORY THE CUT RECORDS ------------------------------------------------------------------------

test("a supersededBy is a PR number or a ref, and a bad value is refused by name", () => {
  assert.deepEqual(resolveSupersededBy(LANDED, { repo: REPO }), { ok: true, ref: `${REPO}#${LANDED}` }, "a bare number borrows the row's repository");
  assert.deepEqual(resolveSupersededBy(LANDED, { repo: null }), { ok: true, ref: LANDED }, "with none to borrow it is kept as the number it is - judged later, in the repository the row carries");
  assert.deepEqual(resolveSupersededBy(`${REPO}#${LANDED}`), { ok: true, ref: `${REPO}#${LANDED}` }, "a ref carries its own repository");
  assert.deepEqual(resolveSupersededBy(`https://github.com/${REPO}/pull/${LANDED}`), { ok: true, ref: `${REPO}#${LANDED}` }, "and a PR URL carries both");
  assert.deepEqual(resolveSupersededBy(null), { ok: true, ref: null }, "null clears it");
  const bad = resolveSupersededBy("the other one");
  assert.equal(bad.ok, false);
  assert.match(bad.error, /supersededBy/);
  assert.match(bad.error, /pull request number/, "the refusal keeps the words the earlier door used");
  assert.match(bad.error, /the edit wrote nothing/);
  assert.ok(EDIT_FIELDS.includes("repo"), "the repository is a field the edit door carries");
  // A stored value of either spelling reads back as the number, and anything else reads as absent.
  assert.equal(supersededPrOf({ supersededBy: `${REPO}#${LANDED}` }), LANDED, "a ref reads as its number");
  assert.equal(supersededPrOf({ supersededBy: LANDED }), LANDED);
  assert.equal(supersededPrOf({ supersededBy: "nope" }), null);
});

test("a repo the edit door cannot read is refused by name, not stored as nothing", () => {
  const { tasks } = editTask([{ id: 1, title: "a row", state: "queued", detail: "" }], 1, { title: "a row" });
  assert.throws(
    () => editTask(tasks, 1, { repo: "agent-worktree-gui/.worktrees/tree" }),
    (err) => err.code === "queue-repo" && /<owner>\/<repo>/.test(err.message) && /the edit wrote nothing/.test(err.message),
    "a path with more than one segment is not a repository name",
  );
  assert.equal(editTask(tasks, 1, { repo: `${REPO}.git` }).task.repo, REPO, "a clone URL's name is read, not taken literally");
  assert.equal(editTask(tasks, 1, { repo: null }).task.repo, null, "null clears it");
});

// ---- 3 and 4. THE CLOSE, ON ITS DOCUMENTED EVIDENCE ------------------------------------------------------------

test("a rebuilt row reaches done on its superseding PR, stated as a ref, with no tree and no repository of its own", () => {
  const row = { id: 1812, title: "rebuilt", detail: "the first PR was closed unmerged", reviewPr: `${REPO}#${CLOSED}`, supersededBy: `${REPO}#${LANDED}` };
  const receipts = [closedRed(CLOSED, REBASE_RED), greenPost(LANDED, { repo: REPO })];
  const allowed = doneReceiptRefusal({ row, by: "assistant-3", receipts });
  assert.equal(allowed.ok, true, "the done is allowed by the superseding PR's green post-merge receipt");
  assert.equal(allowed.supersededBy, LANDED);
  assert.match(allowed.note, new RegExp(`PR #${CLOSED}`), "the note names the PR the row carried");
  assert.match(allowed.note, new RegExp(`PR #${LANDED}`), "and the PR that landed the work");
  assert.match(allowed.note, new RegExp(MERGED_AT.slice(0, 7)), "and the merge the receipt was read at");
  // THE REF NAMES THE REPOSITORY, so the receipt is found without the row carrying one and without a tree: that is
  // the whole difference between this and a bare number, and it is what makes the evidence readable later.
  assert.equal(
    doneReceiptRefusal({ row: { id: 1812, detail: "rebuilt", supersededBy: `${REPO}#${LANDED}` }, by: "assistant-3", receipts: [greenPost(LANDED, { repo: REPO })] }).ok,
    true,
    "a row that names only the superseding PR closes on it",
  );

  // THE SAME ROW WITH NO RECEIPT IS REFUSED: a documented number is judged, never waved through - and a ref the
  // schema used to drop silently closed the row with no proof at all, which is the hole this half closes.
  const absent = doneReceiptRefusal({ row, by: "assistant-3", receipts: [closedRed(CLOSED, REBASE_RED)] });
  assert.equal(absent.ok, false, "no receipt for the superseding PR is not green");
  assert.match(absent.error, new RegExp(`PR #${LANDED}`));
  assert.match(absent.error, /no landing receipt for it in JLRoper\/agent-worktree-gui/, "the refusal names the repository the ref states");
  assert.match(absent.error, new RegExp(`npm run verify:landing -- ${LANDED} --repo-key ${REPO}`), "and the command that settles it");

  // AND A RED ONE IS REFUSED WITH ITS OWN REASON.
  const red = doneReceiptRefusal({
    row,
    by: "assistant-3",
    receipts: [closedRed(CLOSED, REBASE_RED), closedRed(LANDED, "docs/reports/x.html is not on main", { repo: REPO })],
  });
  assert.equal(red.ok, false);
  assert.match(red.error, /its landing receipt is RED/);
  assert.match(red.error, /docs\/reports\/x\.html is not on main/, "the superseding receipt's own sentence is quoted");
});

test("a closed PR with no evidence of why is still refused, quoting that PR's own red", () => {
  const row = { id: 1807, detail: "the PR was closed", reviewPr: `${REPO}#${CLOSED}` };
  const refused = doneReceiptRefusal({ row, by: "assistant-3", receipts: [closedRed(CLOSED, REBASE_RED, { repo: REPO })] });
  assert.equal(refused.ok, false);
  assert.match(refused.error, new RegExp(`names PR #${CLOSED}`));
  assert.match(refused.error, /its landing receipt is RED/);
  assert.match(refused.error, /rebase the branch and run this again/, "the receipt's own reason, not a generic word");
  assert.doesNotMatch(refused.error, /supersededBy/, "a row that names no superseding PR is not told about one");

  // THE MISSING-EVIDENCE REFUSAL IS UNTOUCHED: a row that records no landing is refused for what it lacks, whatever
  // its prose cites, and a row that names no landing at all closes exactly as it did.
  const prose = doneReceiptRefusal({ row: { id: 1807, detail: `the done quotes PR #${CLOSED} as the case it documents` }, by: "assistant-3", receipts: [] });
  assert.equal(prose.ok, false);
  assert.match(prose.error, /MISSING LANDING EVIDENCE/);
  assert.match(prose.error, /no reviewPr/);
  assert.equal(doneReceiptRefusal({ row: { id: 9, title: "research", reason: "answered" }, by: "assistant-3", receipts: [] }), null, "a research row is unaffected");
  assert.equal(doneReceiptRefusal({ row, by: "reader", receipts: [] }), null, "the reader is never blocked");
});

// ---- the route: the cut records the repository, and the door reads it -------------------------------------------

async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-row-repo-"));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  await mkdir(path.join(dir, "landing-receipts"), { recursive: true });
  // THE PROJECT'S OWN TREE, as a cut leaves it: a checkout whose origin names the repository. Removed inside the test
  // that has to prove the record answers after the tree is gone.
  const tree = path.join(dir, "tree");
  await mkdir(tree, { recursive: true });
  git(tree, "init", "-q");
  git(tree, "remote", "add", "origin", `git@github.com:${REPO}.git`);
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
  t.after(async () => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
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
  const row = (id = 1) => JSON.parse(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8")).tasks.find((t) => Number(t.id) === Number(id));
  const filed = async (fields = {}) => {
    const added = assistant.queueMutate("assistant-1", "add", { title: "the row", ...fields }, { by: "assistant-3" });
    assert.equal(added.ok, true);
    return added.task.id;
  };
  const receipt = (doc) => assert.equal(writeReceipt(dir, doc).ok, true, `receipt for PR ${doc.pr} was written`);
  return { dir, tree, assistant, call, row, filed, receipt };
}

test("a row cut with its repository records it, and a bare number resolves after the tree is gone", async (t) => {
  const p = await panel(t);
  const id = await p.filed({ detail: "a row a SPAWN is about to carry" });

  // THE CUT: the panel knows the project and reads its repository off the tree it is cutting. This is the one moment
  // all of it is known, and the row is stamped here rather than left to be derived later.
  const linked = p.assistant.linkSpawnTask("assistant-1", id, { id: "job-1", thread: "wtgui-row-1812-aaaa", cwd: p.tree, worktreePath: p.tree, branch: "20270101_1118_ASSISTANT-3_closePath" });
  assert.ok(linked, "the cut linked the row");
  assert.equal(p.row(id).worktree.replace(/\\/g, "/"), p.tree.replace(/\\/g, "/"), "the row names the tree the cut made");
  assert.equal(p.row(id).repo, REPO, "and the repository that tree is a clone of, recorded at the cut");

  // THE TREE GOES AWAY, which is what a settled or reaped worktree is: nothing on disk can answer for the row now.
  await rm(p.tree, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  assert.equal(repoKeyOfTree(p.tree), null, "the tree can no longer name its repository - the record on the row is what answers");

  // THE BARE NUMBER, through the real door: resolved against the row's own record, and the answer carries the ref.
  const reviewed = await p.call({ assistantId: "assistant-1", action: "edit", id, reviewPr: 1874 });
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.payload));
  assert.equal(reviewed.payload.task.reviewPr, `${REPO}#1874`, "the answer carries the ref it stored");
  assert.equal(p.row(id).reviewPr, `${REPO}#1874`, "and the file carries it");

  // THE SUPERSEDING PR, the same way: a bare number becomes the ref the row can be judged by later.
  const superseded = await p.call({ assistantId: "assistant-1", action: "edit", id, supersededBy: LANDED });
  assert.equal(superseded.status, 200, JSON.stringify(superseded.payload));
  assert.equal(superseded.payload.task.supersededBy, `${REPO}#${LANDED}`);
  assert.equal(p.row(id).supersededBy, `${REPO}#${LANDED}`);

  // AND A ROW THAT RECORDED NOTHING STILL REFUSES: the kept refusal, measured through the same door.
  const bareId = await p.filed({ detail: "filed by hand, no cut, no tree" });
  const refused = await p.call({ assistantId: "assistant-1", action: "edit", id: bareId, reviewPr: 1874 });
  assert.equal(refused.status, 400, "a number no record can place is refused");
  assert.match(String(refused.payload.error), /bare pull request number/);
  assert.equal(p.row(bareId).reviewPr, null, "nothing was written");
});

test("the route closes a rebuilt row on its superseding PR stated as a ref, and refuses it without one", async (t) => {
  const p = await panel(t);
  p.receipt(closedRed(CLOSED, REBASE_RED, { repo: REPO }));
  p.receipt(greenPost(LANDED, { repo: REPO }));

  // THE ROW AS THE BRIEF DESCRIBES IT: its own PR was closed unmerged and rebuilt as another. No tree (the cut was
  // never made or the tree is gone), no repository field - the evidence the row states carries its own.
  const id = await p.filed({
    detail: `PR #${CLOSED} was rebuilt rather than re-aligned and closed unmerged.`,
    reviewPr: `${REPO}#${CLOSED}`,
    supersededBy: `${REPO}#${LANDED}`,
  });

  const closed = await p.call({ assistantId: "assistant-1", action: "state", id, state: "done", by: "assistant-3" });
  assert.equal(closed.status, 200, `the row closes on its documented evidence: ${JSON.stringify(closed.payload.error || "")}`);
  assert.equal(closed.payload.task.state, "done");
  assert.match(String(closed.payload.task.detail), /^rebuilt:/m, "the record reads as the rebuild it was");
  assert.match(String(closed.payload.task.detail), new RegExp(`PR #${CLOSED}`), "naming the PR the row carried");
  assert.match(String(closed.payload.task.detail), new RegExp(`PR #${LANDED}`), "and the one that landed the work");
  assert.equal(p.row(id).supersededBy, `${REPO}#${LANDED}`, "the evidence survives the close on disk");

  // THE SAME ROW WITH NO RECEIPT FOR THE SUPERSEDING PR IS REFUSED - the ref is judged, not trusted.
  const unproved = await p.filed({
    detail: `PR #${CLOSED} was rebuilt as #${CLOSED + 9}.`,
    reviewPr: `${REPO}#${CLOSED}`,
    supersededBy: `${REPO}#${CLOSED + 9}`,
  });
  const refused = await p.call({ assistantId: "assistant-1", action: "state", id: unproved, state: "done", by: "assistant-3" });
  assert.equal(refused.status, 400);
  assert.match(String(refused.payload.error), new RegExp(`PR #${CLOSED + 9}`));
  assert.match(String(refused.payload.error), /no landing receipt for it/);
  assert.notEqual(p.row(unproved).state, "done", "a refused done writes nothing");
});
