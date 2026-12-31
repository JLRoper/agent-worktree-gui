// THE PR A LANDING CLAIM IS JUDGED ON, WHICH IS THE ROW'S OWN (queue row 1735).
//
// The defect: the done gate took the FIRST `PR #<n>` it could find in the row's prose, so a row that quoted a pull
// request as EVIDENCE - row 1718's detail cites PR #37, an open run-branch PR - was refused every time for a missing
// receipt for #37, while its own PR 86 was MERGED at 7e69053 with a GREEN receipt (pr-86-ia-n8n-workflow.json) on disk.
//
// The rule this file pins: the gate keys on the PR the row actually LANDED - `selfLanded`, `reviewPr`, or a landing
// receipt whose own `row` is this row's id - and never on a number quoted in prose. The fixtures below are built here
// and are NOT row 1718: the point is the shape, not one row's history.
//
// Three facts, in the order the brief asks for them:
//   1. a row whose detail quotes an open PR still closes when its own PR is landed and green;
//   2. a genuine merged-PR row with no green receipt is still refused, and the refusal names ITS PR, never the quoted one;
//   3. the same two answers through the real POST /api/assistant/queue door, because that is where the refusal was felt.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { doneReceiptRefusal, namedPr, writeReceipt } from "../lib/landing-receipt.js";

const MERGED_AT = "7e69053847de77bafaa5a93c4482c53f78a7e4d8";
const TESTED_AT = "2188e046335d633eb10a1a39d1f1ad9945804851";
const OWN_PR = 86;
const QUOTED_PR = 37;
const REPO = "IA/n8n-workflow";

const greenPost = (pr, extra = {}) => ({
  schema: "landing-receipt/2",
  phase: "post",
  pr,
  repo: REPO,
  url: `https://git.sefl.com/projects/IA/repos/n8n-workflow/pull-requests/${pr}`,
  state: "MERGED",
  ok: true,
  at: "2026-12-31T12:30:00.000Z",
  tested_sha: TESTED_AT,
  merge_commit: MERGED_AT,
  reds: [],
  ...extra,
});
const redPost = (pr, message, extra = {}) => ({
  ...greenPost(pr, extra),
  ok: false,
  reds: [{ kind: "test", path: "tools/run-pr-lifecycle.test.mjs", message }],
});

// THE SHAPE THE GATE USED TO GET WRONG: the row's own landing is recorded, and its detail also quotes another PR as
// evidence of the defect the row was filed over. Nothing about the quoted number may decide the close.
const quotedRow = (extra = {}) => ({
  id: 1901,
  title: "LANDING: the run-branch lifecycle reaches its next step",
  detail: `the measured defect: PR #${QUOTED_PR} is an open run-branch PR that never advances; the work landed under PR #${OWN_PR}`,
  selfLanded: { pr: OWN_PR, state: "MERGED" },
  ...extra,
});

test("a row whose detail quotes an open PR still closes when its own PR is landed and green", () => {
  const row = quotedRow();
  // The quoted number names nothing the gate reads: `namedPr` answers the row's own landing.
  assert.equal(namedPr(row).pr, OWN_PR, "the row's own landed PR is what the gate reads");
  assert.equal(namedPr({ detail: row.detail }), null, "a row with only a quoted PR names none of its own");

  // 1. The green receipt for the row's own PR lets the done through - with NO receipt for the quoted #37 anywhere.
  const receipts = [greenPost(OWN_PR)];
  assert.equal(doneReceiptRefusal({ row, by: "assistant-2", receipts, repo: REPO }), null, "the row closes on its own green receipt");
  // And a receipt for the quoted PR is not what made it close: it closes without one, and a RED receipt for the quoted
  // number changes nothing either.
  assert.equal(doneReceiptRefusal({ row, by: "assistant-2", receipts: [greenPost(OWN_PR), redPost(QUOTED_PR, "that open PR is not this row's")], repo: REPO }), null);
  // 2. A row whose own PR is recorded by its LANDING RECORD alone (a receipt stamped with the row id, `--row 1902`)
  // answers exactly as the selfLanded shape does.
  const stamped = { id: 1902, title: "LANDING: the same work, recorded by its receipt", detail: `PR #${QUOTED_PR} is the defect this row cites` };
  assert.equal(
    doneReceiptRefusal({ row: stamped, by: "assistant-2", receipts: [greenPost(OWN_PR, { row: stamped.id })], repo: REPO }),
    null,
    "a receipt stamped with the row's id is the row's landing record, and a green one closes it",
  );
});

test("a genuine merged-PR row with no green receipt is still refused, and the refusal names its own PR", () => {
  const row = quotedRow();
  // NO RECEIPT AT ALL: nobody checked is not green, and the sentence is about #86 - never about the quoted #37.
  const absent = doneReceiptRefusal({ row, by: "assistant-2", receipts: [], repo: REPO });
  assert.equal(absent.ok, false, "a recorded landing with nothing on disk is refused");
  assert.match(absent.error, /names PR #86/);
  assert.doesNotMatch(absent.error, /PR #37/, "the PR the brief cites as evidence is never the one the row is judged on");
  assert.match(absent.error, /npm run verify:landing -- 86/, "the refusal hands back the command that settles it");

  // A RED RECEIPT for its own PR: refused, with that receipt's own reason quoted.
  const red = doneReceiptRefusal({ row, by: "assistant-2", receipts: [redPost(OWN_PR, "tools/run-pr-lifecycle.test.mjs FAILS (5 pass, 1 fail)")], repo: REPO });
  assert.equal(red.ok, false, "a red receipt is a red landing even though the merge succeeded");
  assert.match(red.error, /names PR #86/);
  assert.match(red.error, /its landing receipt is RED/);
  assert.match(red.error, /tools\/run-pr-lifecycle\.test\.mjs FAILS/);
  assert.doesNotMatch(red.error, /PR #37/);

  // THE RECEIPT FOR THE QUOTED PR IS NOT A SUBSTITUTE: a green #37 does not answer for the row's own #86.
  const wrongNumber = doneReceiptRefusal({ row, by: "assistant-2", receipts: [greenPost(QUOTED_PR)], repo: REPO });
  assert.equal(wrongNumber.ok, false, "another PR's green is not this row's landing");
  assert.match(wrongNumber.error, /names PR #86/);
});

// ---- the door: the same two answers through the real route ---------------------------------------------------

test("the done door closes a row that quotes an open PR, and refuses it only on its own red receipt", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-own-pr-gate-"));
  const assistantFile = path.join(dir, "assistant.json");
  writeFileSync(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  mkdirSync(path.join(dir, "landing-receipts"), { recursive: true });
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
  const row = (id) => JSON.parse(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8")).tasks.find((x) => Number(x.id) === Number(id));
  const filed = (fields = {}) => {
    const added = assistant.queueMutate("assistant-1", "add", { title: "the row that quotes an open PR", ...fields }, { by: "assistant-2" });
    assert.equal(added.ok, true, JSON.stringify(added.error));
    return added.task.id;
  };
  try {
    // A RED RECEIPT for the row's own PR: the door refuses, and the error is about #86.
    assert.equal(writeReceipt(dir, redPost(OWN_PR, "tools/run-pr-lifecycle.test.mjs FAILS (5 pass, 1 fail)")).ok, true);
    const id = await filed({ detail: quotedRow().detail, selfLanded: { runId: "job-1", pr: OWN_PR, state: "MERGED" } });
    const refused = await call({ assistantId: "assistant-1", action: "state", id, state: "done", by: "assistant-2", reason: "landed" });
    assert.equal(refused.status, 400, `the red receipt must refuse the done: ${JSON.stringify(refused.payload)}`);
    assert.match(String(refused.payload.error), /names PR #86/);
    assert.doesNotMatch(String(refused.payload.error), /PR #37/, "the quoted open PR is not the row's claim");
    assert.notEqual(row(id).state, "done", "nothing was written");

    // THE SAME ROW, ITS OWN PR GREEN: the door writes the done, and the quoted open PR has no vote.
    assert.equal(writeReceipt(dir, greenPost(OWN_PR)).ok, true);
    const closed = await call({ assistantId: "assistant-1", action: "state", id, state: "done", by: "assistant-2", reason: "landed and green" });
    assert.equal(closed.status, 200, `the green receipt must let the done through: ${JSON.stringify(closed.payload)}`);
    assert.equal(row(id).state, "done");
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
