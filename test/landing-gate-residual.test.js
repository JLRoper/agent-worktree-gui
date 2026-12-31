// THE DONE GATE'S LAST RESORT, AND THE FIELD THAT ENDS IT (queue row 1749).
//
// Row 1749 was measured on row 1735, whose own landing was PR 1835 at 60caf89 with a GREEN receipt and whose done was
// still refused with "#1735 names PR #86, and its landing receipt is RED". Three findings, and this file pins the
// three fixtures the brief asks for plus the door the fix depends on:
//
//   1. FIXTURE 1 - a row whose detail quotes an open PR CLOSES when its `reviewPr` names a green landing. The quoted
//      number is never judged, and a same-numbered red receipt in the row's own repository does not reach it.
//   2. FIXTURE 2 - a row with no recorded PR whose detail quotes a PR is REFUSED, and the sentence names the MISSING
//      LANDING EVIDENCE (`reviewPr`, `selfLanded.pr`, a receipt written for the row's id) instead of the quoted number.
//      A row that quotes no PR at all closes untouched, which is what keeps a research row closing normally.
//   3. FIXTURE 3 - a row's own green receipt WINS over a red one for a same-numbered PR elsewhere, both shapes: a
//      `reviewPr` in the row's own repository, and a receipt stamped with the row's id.
//
// And the door finding 2 measured: `reviewPr` IS SETTABLE - a ref, a bare number read in the row's own repository, and
// the PR's URL - the stored value is reported back, and a value the door cannot read is refused by name instead of
// answered ok over a write of `null`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { doneReceiptRefusal, prRefOf, quotedPrOf, writeReceipt } from "../lib/landing-receipt.js";
import { resolveReviewPr } from "../lib/assistant/queue.js";
import { git } from "../tools/panel-testkit.mjs";

const LANDING = 1835; // the row's own PR: MERGED, and green on disk
const QUOTED = 86; // the PR the detail quotes as EVIDENCE of the case the row documents
const PANEL_REPO = "JLRoper/agent-worktree-gui"; // the row's own repository
const OTHER_REPO = "IA/n8n-workflow"; // another project's PR 86, green there
const MERGED_AT = "60caf89f3c2a97434eb8a25bf5291af304a6a434";
const TESTED_AT = "15f103a0ddf03b3e72d191b12a2872d5fbeb7af7";

const receiptFor = (pr, repo, extra = {}) => ({
  schema: "landing-receipt/2",
  phase: "post",
  pr,
  repo,
  url: `https://github.com/${repo}/pull/${pr}`,
  state: "MERGED",
  ok: true,
  at: "2026-12-31T22:35:59.297Z",
  tested_sha: TESTED_AT,
  merge_commit: MERGED_AT,
  reds: [],
  ...extra,
});
const green = (pr, repo, extra = {}) => receiptFor(pr, repo, extra);
const red = (pr, repo, message, extra = {}) => ({
  ...receiptFor(pr, repo, extra),
  ok: false,
  reds: [{ kind: "file", path: "lib/deleted-long-ago.js", message }],
});

// THE ROW THE CASE DOCUMENTS: its detail quotes a PR as EVIDENCE, and it records no landing of its own. The number it
// quotes is never the number it is judged on.
const quotingRow = (extra = {}) => ({
  id: 1751,
  title: "LANDING: the gate keys a row on a PR quoted in its detail",
  detail: `MEASURED on row 1735: its detail quotes PR #${QUOTED} as the case it documents, and its own landing was PR #${LANDING}.`,
  ...extra,
});

// ---- FIXTURE 1: the recorded PR decides, the quoted one does not ------------------------------------------------

test("FIXTURE 1: a row whose detail quotes an open PR closes when its reviewPr names a green landing", () => {
  const row = quotingRow({ reviewPr: `${PANEL_REPO}#${LANDING}` });
  const receipts = [green(LANDING, PANEL_REPO), red(QUOTED, PANEL_REPO, "the files this merge carried were deleted later")];
  assert.equal(doneReceiptRefusal({ row, by: "assistant-2", receipts, repo: PANEL_REPO }), null, "the row closes on its recorded landing");
  // The quoted PR is not read: a receipt for it (of either colour) changes nothing, and the row closes with none at all.
  assert.equal(doneReceiptRefusal({ row, by: "assistant-2", receipts: [green(LANDING, PANEL_REPO)], repo: PANEL_REPO }), null);
  assert.equal(doneReceiptRefusal({ row, by: "assistant-2", receipts: [red(LANDING, PANEL_REPO, "a red landing")], repo: PANEL_REPO }).ok, false, "its own red still refuses");
});

// ---- FIXTURE 2: nothing recorded, prose quoted -> refused for the missing evidence ------------------------------

test("FIXTURE 2: a row with no recorded PR whose detail quotes a PR is refused for the missing landing evidence", () => {
  const row = quotingRow();
  assert.deepEqual(quotedPrOf(row), { pr: QUOTED, field: "detail" }, "the prose reader finds the quoted number, for the sentence only");
  const refused = doneReceiptRefusal({ row, by: "assistant-2", receipts: [red(QUOTED, PANEL_REPO, "can never be green")], repo: PANEL_REPO });
  assert.equal(refused.ok, false, "a row that records no landing is refused");
  const error = refused.error;
  assert.match(error, /MISSING LANDING EVIDENCE/, "the sentence names what is missing");
  assert.match(error, /no reviewPr/, "and the first record that would answer it");
  assert.match(error, /no selfLanded\.pr/, "and the second");
  assert.match(error, /no landing receipt written for row 1751/, "and the third, with the row's id");
  assert.match(error, /quotes PR #86/, "the quoted number is named as the citation it is");
  assert.match(error, /does not judge that number/, "and the gate says plainly that it is not judged");
  assert.match(error, /POST \/api\/assistant\/queue/, "the remedy is the edit door");
  assert.match(error, /--row 1751/, "and the receipt stamped with the row's id");
  // THE OLD SENTENCE IS GONE: no verdict on the quoted number, no receipt read for it, no command for it.
  assert.doesNotMatch(error, /names PR #86/, "the close is not refused for a PR the row only quotes");
  assert.doesNotMatch(error, /its landing receipt is RED/, "the red receipt for the same number is never consulted");
  assert.doesNotMatch(error, /verify:landing -- 86/, "and no command hands back the quoted number");
  // A ROW THAT QUOTES NO PR IS UNTOUCHED: the research row's close is what the last resort must not break.
  assert.equal(doneReceiptRefusal({ row: { id: 9, title: "research: read the reaper", detail: "answered, nothing to land" }, by: "assistant-2", receipts: [] }), null);
  // AND A ROW WITH A RECEIPT OF ITS OWN IS NOT READ THROUGH ITS PROSE AT ALL: the record, not the sentence, is judged.
  assert.equal(
    doneReceiptRefusal({ row, by: "assistant-2", receipts: [green(QUOTED, PANEL_REPO, { row: row.id })], repo: PANEL_REPO }),
    null,
    "a green receipt stamped with the row's id closes it, quoted PR or not",
  );
});

// ---- FIXTURE 3: the row's own green wins over a same-numbered red elsewhere -------------------------------------

test("FIXTURE 3: a row's own green receipt wins over a red one for a same-numbered PR elsewhere", () => {
  const quotedElsewhere = red(QUOTED, PANEL_REPO, "PR 86 in this repository was merged and its files were deleted later");
  // (a) A recorded `reviewPr` in ANOTHER repository is judged in that repository: the row's own green wins.
  const reviewed = { id: 1752, detail: `the case quotes PR #${QUOTED} too`, reviewPr: `${OTHER_REPO}#${QUOTED}` };
  assert.equal(
    doneReceiptRefusal({ row: reviewed, by: "assistant-2", receipts: [quotedElsewhere, green(QUOTED, OTHER_REPO)], repo: PANEL_REPO }),
    null,
    "the green in the row's own repository answers, the red for the same number elsewhere does not",
  );
  // (b) A receipt STAMPED WITH THE ROW'S ID is the row's own record, and a green one wins over a red one - whichever
  // was written last. The red is read only when the row has no green record at all.
  const stamped = { id: 1753, detail: `the case quotes PR #${QUOTED}` };
  const ownGreen = green(QUOTED, OTHER_REPO, { row: stamped.id, at: "2026-12-31T22:30:00.000Z" });
  const ownRed = red(LANDING, OTHER_REPO, "an earlier attempt that never landed", { row: stamped.id, at: "2026-12-31T22:40:00.000Z" });
  assert.equal(
    doneReceiptRefusal({ row: stamped, by: "assistant-2", receipts: [quotedElsewhere, ownGreen, ownRed], repo: OTHER_REPO }),
    null,
    "the row's own GREEN record wins over a newer red one",
  );
  const onlyRed = doneReceiptRefusal({ row: stamped, by: "assistant-2", receipts: [ownRed], repo: OTHER_REPO });
  assert.equal(onlyRed.ok, false, "with no green record the row's red still refuses");
  assert.match(onlyRed.error, /its landing receipt is RED/, "and refuses with that receipt's own reason");
});

// ---- the field: reviewPr is settable, and the stored value is reported back -----------------------------------

test("reviewPr reads a ref, a bare number and a PR URL, and refuses anything else by name", () => {
  assert.deepEqual(prRefOf(`${PANEL_REPO}#${LANDING}`), { ref: `${PANEL_REPO}#${LANDING}`, number: LANDING, repo: PANEL_REPO, from: "ref" });
  assert.deepEqual(prRefOf(String(LANDING)), { ref: null, number: LANDING, repo: null, from: "number" });
  assert.equal(prRefOf("#1835").number, LANDING);
  assert.deepEqual(prRefOf(`https://github.com/${PANEL_REPO}/pull/${LANDING}`), { ref: `${PANEL_REPO}#${LANDING}`, number: LANDING, repo: PANEL_REPO, from: "url" });
  assert.deepEqual(prRefOf(`https://git.sefl.com/projects/IA/repos/n8n-workflow/pull-requests/86`), { ref: "IA/n8n-workflow#86", number: 86, repo: "IA/n8n-workflow", from: "url" });
  assert.equal(prRefOf("the other one"), null);
  assert.equal(prRefOf("0"), null, "PR 0 is not a pull request");

  assert.deepEqual(resolveReviewPr("1835", { repo: PANEL_REPO }), { ok: true, ref: `${PANEL_REPO}#${LANDING}` }, "a bare number borrows the row's repository");
  assert.deepEqual(resolveReviewPr(`https://github.com/${PANEL_REPO}/pull/${LANDING}`), { ok: true, ref: `${PANEL_REPO}#${LANDING}` }, "a URL carries its own");
  assert.deepEqual(resolveReviewPr(null), { ok: true, ref: null }, "null clears it");
  const noRepo = resolveReviewPr(1835, { repo: null });
  assert.equal(noRepo.ok, false);
  assert.match(noRepo.error, /bare pull request number/, "a number with no repository is refused, not written as null");
  assert.match(noRepo.error, /the edit wrote nothing/);
  assert.equal(resolveReviewPr("the other one").ok, false, "a value that names no PR is refused");
});

// ---- the door: the two closures and the edit, through the real POST route ------------------------------------

function panel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-residual-gate-"));
  const assistantFile = path.join(dir, "assistant.json");
  writeFileSync(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  mkdirSync(path.join(dir, "landing-receipts"), { recursive: true });
  // A TREE WHOSE ORIGIN NAMES THE ROW'S REPOSITORY: the door reads `reviewPr`'s bare number in the repository the
  // row's own tree is a clone of, and a bare directory names no repository at all.
  const tree = path.join(dir, "tree");
  mkdirSync(tree, { recursive: true });
  git(tree, "init", "-q");
  git(tree, "remote", "add", "origin", `git@github.com:${PANEL_REPO}.git`);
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
  const row = (id) =>
    JSON.parse(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8")).tasks.find((x) => Number(x.id) === Number(id));
  const filed = (fields = {}) => {
    const added = assistant.queueMutate("assistant-1", "add", { title: "the row that quotes a PR", ...fields }, { by: "assistant-2" });
    assert.equal(added.ok, true, JSON.stringify(added.error));
    return added.task.id;
  };
  const receipt = (doc) => assert.equal(writeReceipt(dir, doc).ok, true, `receipt for PR ${doc.pr} was written`);
  return { call, row, filed, receipt, tree };
}

test("the door refuses a quoting row for the missing evidence, then closes it once reviewPr names the green landing", async (t) => {
  const p = panel(t);
  p.receipt(green(LANDING, PANEL_REPO));
  p.receipt(red(QUOTED, PANEL_REPO, "the files this merge carried were deleted later"));
  const id = p.filed({ detail: quotingRow().detail, worktree: p.tree });

  // 1. THE MEASURED REFUSAL: nothing recorded, a PR quoted, and the sentence is about the missing evidence.
  const refused = await p.call({ assistantId: "assistant-1", action: "state", id, state: "done", by: "assistant-2", reason: "landed" });
  assert.equal(refused.status, 400, `a quoting row with no record must refuse: ${JSON.stringify(refused.payload)}`);
  assert.match(String(refused.payload.error), /MISSING LANDING EVIDENCE/);
  assert.match(String(refused.payload.error), /quotes PR #86/);
  assert.doesNotMatch(String(refused.payload.error), /its landing receipt is RED/, "the red for the same number is not read");
  assert.equal(p.row(id).state, "queued", "nothing was written");

  // 2. THE FIELD, AND THE STORED VALUE REPORTED BACK: a BARE NUMBER is read in the row's own repository.
  const edited = await p.call({ assistantId: "assistant-1", action: "edit", id, reviewPr: LANDING });
  assert.equal(edited.status, 200, JSON.stringify(edited.payload));
  assert.equal(edited.payload.task.reviewPr, `${PANEL_REPO}#${LANDING}`, "the answer carries the stored ref, not the number that was sent");
  assert.equal(p.row(id).reviewPr, `${PANEL_REPO}#${LANDING}`, "and the file carries it");

  // 3. THE CLOSE: the quoted PR's red is on disk and does not reach this row.
  const closed = await p.call({ assistantId: "assistant-1", action: "state", id, state: "done", by: "assistant-2", reason: "landed and green" });
  assert.equal(closed.status, 200, `the green receipt for the recorded PR must close it: ${JSON.stringify(closed.payload.error || "")}`);
  assert.equal(p.row(id).state, "done");
});

test("the door takes a PR URL for reviewPr, clears it with an empty value, and refuses one it cannot read", async (t) => {
  const p = panel(t);
  // A URL carries its own repository, so a row with NO tree can still name its landing this way.
  const bare = p.filed({ detail: "no tree, no repository of its own" });
  const viaUrl = await p.call({ assistantId: "assistant-1", action: "edit", id: bare, reviewPr: `https://github.com/${PANEL_REPO}/pull/${LANDING}` });
  assert.equal(viaUrl.status, 200, JSON.stringify(viaUrl.payload));
  assert.equal(viaUrl.payload.task.reviewPr, `${PANEL_REPO}#${LANDING}`);
  const cleared = await p.call({ assistantId: "assistant-1", action: "edit", id: bare, reviewPr: "" });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.payload.task.reviewPr, null, "an empty value clears the field deliberately");

  // A BARE NUMBER WITH NO REPOSITORY TO READ IT IN is refused by name, and the row is untouched.
  const number = await p.call({ assistantId: "assistant-1", action: "edit", id: bare, reviewPr: LANDING });
  assert.equal(number.status, 400, "a number the row cannot place is refused, not stored as null");
  assert.match(String(number.payload.error), /bare pull request number/);
  assert.equal(p.row(bare).reviewPr, null);

  // A VALUE THAT NAMES NO PULL REQUEST AT ALL is refused by name too - the write that used to answer ok and store null.
  const junk = await p.call({ assistantId: "assistant-1", action: "edit", id: bare, reviewPr: "the other one" });
  assert.equal(junk.status, 400);
  assert.match(String(junk.payload.error), /reviewPr/);
  assert.match(String(junk.payload.error), /the edit wrote nothing/);
  assert.equal(p.row(bare).reviewPr, null);
});
