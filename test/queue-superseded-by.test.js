// A SUPERSEDED PR WEDGES ITS ROW FOREVER, AND THE FIX IS TWO FIELDS AND ONE WORD (queue row 1779).
//
// Measured on row 1698: its work landed by PR #1804 (MERGED, receipt GREEN) after its own PR #1797 was rebuilt and
// closed unmerged. The queue then refused the row's done with `#1698 names PR #1797, and its landing receipt is RED`,
// and `verify:landing` on #1797 says the rest - a CLOSED PR can never carry a post-merge receipt, so the row was
// unclosable forever. All three doors were shut: `abandoned` was not a state, `edit` did not carry `pr`, and no field
// anywhere named the PR that DID carry the work.
//
// What this file pins, in the order the brief asks for:
//
//   1. a row whose own PR is CLOSED and whose `supersededBy` is MERGED closes done, and the note written into its
//      record names BOTH numbers;
//   2. a row whose `supersededBy` receipt is RED is still refused, with THAT receipt's own reason quoted;
//   3. a row with no `supersededBy` behaves exactly as it did: a red or missing receipt refuses, a green post-merge
//      receipt allows, and a row that names no landing at all still closes untouched;
//   4. `abandoned` without a reason is refused BY NAME through the route, and `abandoned` with one is accepted and
//      stamped on the row.
//
// The guard is pure, so the first three are also pinned without a panel; the route proof at the end drives the real
// `POST /api/assistant/queue` door for all four, because a door that answers 200 over a write that never happened is
// the defect this board keeps re-learning.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { doneReceiptRefusal, supersededPrOf, writeReceipt } from "../lib/landing-receipt.js";
import { TASK_STATES, addTask, setTaskState } from "../lib/assistant/queue.js";

const MERGED_AT = "3".repeat(40);
const TESTED_AT = "4".repeat(40);

const greenPost = (pr, extra = {}) => ({
  schema: "landing-receipt/2",
  pr,
  phase: "post",
  ok: true,
  at: "2026-12-31T12:30:00.000Z",
  tested_sha: TESTED_AT,
  merge_commit: MERGED_AT,
  reds: [],
  ...extra,
});
const closedRed = (pr, message) => ({
  schema: "landing-receipt/2",
  pr,
  phase: "pre",
  ok: false,
  at: "2026-12-31T11:52:52.521Z",
  tested_sha: null,
  merge_commit: null,
  reds: [{ kind: "rebase", path: null, message }],
});
const REBASE_RED =
  "the branch does not rebase cleanly onto origin/main over docs/reports/landing-scratch-before-after-2026-12-31.html - rebase the branch and run this again";

// The shape row 1698 carries: its prose names the CLOSED PR, and the PR that carried the work is the authored field.
// AND A ROW'S OWN PR IS RECORDED, NOT QUOTED (queue row 1735): `selfLanded` is the panel's record that the row's PR was
// read MERGED, and it is what the gate keys on; a number in the prose is read by nothing, because a brief quotes PRs
// for every reason there is - row 1718's detail quoted #37 as the evidence of a defect and the gate refused its own
// landed #86 for thirty days of closes.
const wedgedRow = (extra = {}) => ({
  id: 1698,
  title: "the scratch sweep is proved on one kill and never run over the live pile",
  reason: "PR #1797 was rebuilt rather than re-aligned and the original was closed unmerged",
  selfLanded: { pr: 1797, state: "MERGED" },
  supersededBy: 1804,
  ...extra,
});

test("a closed PR plus a green superseding PR closes the row, and the note names both numbers", () => {
  const row = wedgedRow();
  assert.equal(supersededPrOf(row), 1804);
  assert.equal(supersededPrOf({ supersededBy: "nope" }), null);
  assert.equal(supersededPrOf({}), null);
  const receipts = [closedRed(1797, REBASE_RED), greenPost(1804, { url: "https://github.com/JLRoper/agent-worktree-gui/pull/1804" })];
  const allowed = doneReceiptRefusal({ row, by: "assistant-3", receipts });
  assert.equal(allowed.ok, true, "the done is allowed by the superseding PR's receipt");
  assert.equal(allowed.supersededBy, 1804);
  assert.match(allowed.note, /PR #1797/, "the note names the PR the row carried");
  assert.match(allowed.note, /PR #1804/, "the note names the PR that landed the work");
  assert.match(allowed.note, new RegExp(MERGED_AT.slice(0, 7)), "the note names the merge the receipt was read at");
  // The row's OWN PR being green is the ordinary path and writes no note: nothing was rebuilt.
  assert.equal(
    doneReceiptRefusal({ row, by: "assistant-3", receipts: [greenPost(1797), greenPost(1804)] }),
    null,
    "a row that landed by its own PR closes as it always did",
  );
});

test("a supersededBy whose own receipt is RED is still refused, with that receipt's reason quoted", () => {
  const receipts = [
    closedRed(1797, REBASE_RED),
    closedRed(1804, "test/land-version-collision.test.js FAILS (5 pass, 1 fail) - the superseding branch was never proved either"),
  ];
  const refused = doneReceiptRefusal({ row: wedgedRow(), by: "assistant-3", receipts });
  assert.equal(refused.ok, false, "the superseded second number is judged by the same rule, not waved through");
  assert.match(refused.error, /PR #1797/, "the first refusal is still quoted");
  assert.match(refused.error, /PR #1804/, "the second number is named");
  assert.match(refused.error, /its landing receipt is RED/, "the superseded receipt's own sentence is quoted");
  assert.match(refused.error, /test\/land-version-collision\.test\.js FAILS/, "and its own reason, not a generic word");
  // A superseding PR with NO receipt at all is refused the same way: nobody checked is not green.
  const absent = doneReceiptRefusal({ row: wedgedRow(), by: "assistant-3", receipts: [closedRed(1797, REBASE_RED)] });
  assert.equal(absent.ok, false);
  assert.match(absent.error, /no landing receipt for it/);
  assert.match(absent.error, /npm run verify:landing -- 1804/, "the refusal hands back the command that settles it");
});

test("a row with no supersededBy still needs its own RECORDED PR green, and a number in prose is not a claim", () => {
  const row = { id: 1698, title: "the same row before the field existed", reason: "PR #1797 was closed unmerged", selfLanded: { pr: 1797, state: "MERGED" } };
  const red = doneReceiptRefusal({ row, by: "assistant-3", receipts: [closedRed(1797, REBASE_RED)] });
  assert.equal(red.ok, false, "a recorded PR whose receipt is red is still refused");
  assert.match(red.error, /its landing receipt is RED/);
  assert.doesNotMatch(red.error, /supersededBy/);
  assert.match(red.error, /npm run verify:landing -- 1797/);
  assert.equal(
    doneReceiptRefusal({ row, by: "assistant-3", receipts: [greenPost(1797)] }),
    null,
    "a green post-merge receipt on the row's own PR closes it, and writes no note",
  );
  // A NUMBER IN PROSE IS NOT A CLAIM, AND IT IS NOT JUDGED EITHER (queue rows 1735 and 1749): the same row without the
  // recorded PR is refused for the MISSING LANDING EVIDENCE - the field, not the sentence, is what a landing has to
  // record - and the red receipt on the number its prose quotes is never read.
  const prose = doneReceiptRefusal({ row: { id: 1698, reason: "PR #1797 was closed unmerged" }, by: "assistant-3", receipts: [closedRed(1797, REBASE_RED)] });
  assert.equal(prose.ok, false, "a row that records no landing is refused, whatever its prose quotes");
  assert.match(prose.error, /MISSING LANDING EVIDENCE/);
  assert.match(prose.error, /no reviewPr/);
  assert.doesNotMatch(prose.error, /its landing receipt is RED/, "the receipt for the quoted number is not consulted");
  assert.equal(
    doneReceiptRefusal({ row: { id: 9, title: "research: read the reaper", reason: "answered, nothing to land" }, by: "assistant-3", receipts: [] }),
    null,
    "a row that names no landing at all still closes untouched",
  );
  assert.equal(doneReceiptRefusal({ row, by: "reader", receipts: [] }), null, "the reader is never blocked");
  // A supersededBy that names the SAME number as the row's own PR is not a second door: it is the same PR.
  const same = doneReceiptRefusal({ row: { id: 1698, reason: "PR #1797", supersededBy: 1797 }, by: "assistant-3", receipts: [closedRed(1797, REBASE_RED)] });
  assert.equal(same.ok, false);
  assert.doesNotMatch(same.error, /The row's supersededBy names/);
});

test("abandoned is a state with a required reason, and the transform refuses by name without one", () => {
  assert.ok(TASK_STATES.includes("abandoned"), "abandoned is a state, not only a marker on a row");
  const { tasks: added } = addTask([], { title: "work nobody will pick up again" }, { at: new Date("2026-12-31T12:00:00Z") });
  assert.throws(
    () => setTaskState(added, 1, "abandoned", { by: "assistant-3" }),
    (err) => err.code === "queue-state" && /cannot be moved to abandoned without a reason/.test(err.message),
    "a bare abandoned is refused, by name",
  );
  const dropped = setTaskState(added, 1, "abandoned", { by: "assistant-3", reason: "the screen was retired before the work started", at: new Date("2026-12-31T12:05:00Z") });
  assert.equal(dropped.changed, true);
  assert.equal(dropped.task.state, "abandoned");
  assert.equal(dropped.task.reason, "the screen was retired before the work started");
  assert.deepEqual(dropped.task.abandoned, { reason: "the screen was retired before the work started", at: "2026-12-31T12:05:00.000Z", by: "assistant-3" });
  assert.equal(dropped.task.doneAt, null, "abandoned is closed, and it is not a landing: no done clock is stamped");
  // The same sentence again is a no-op; a different one corrects the record.
  assert.equal(setTaskState(dropped.tasks, 1, "abandoned", { by: "assistant-3", reason: "the screen was retired before the work started" }).changed, false);
  assert.equal(
    setTaskState(dropped.tasks, 1, "abandoned", { by: "assistant-3", reason: "the screen was cut from the release" }).task.reason,
    "the screen was cut from the release",
  );
  // Re-queueing an abandoned row takes the marker with it: it is open work again, and a wave gate must not read it closed.
  assert.equal(setTaskState(dropped.tasks, 1, "queued", { by: "reader" }).task.abandoned, null);
});

// ---- the route: all four proofs through the real POST door ------------------------------------------------

async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-superseded-"));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  await mkdir(path.join(dir, "landing-receipts"), { recursive: true });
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
    const added = assistant.queueMutate("assistant-1", "add", { title: "the wedged row", ...fields }, { by: "assistant-3" });
    assert.equal(added.ok, true);
    return added.task.id;
  };
  const receipt = (doc) => assert.equal(writeReceipt(dir, doc).ok, true, `receipt for PR ${doc.pr} was written`);
  return { assistant, call, row, filed, receipt };
}

test("the route closes a row through supersededBy, refuses a red one, and writes both numbers into the note", async (t) => {
  const p = await panel(t);
  p.receipt(closedRed(1797, REBASE_RED));
  p.receipt(greenPost(1804, { url: "https://github.com/JLRoper/agent-worktree-gui/pull/1804" }));

  // 1. THE WEDGE, AS IT READ BEFORE THE FIELD: the row records its own PR (selfLanded) and the done is refused on its
  // receipt. A row whose only mention of the PR is prose is not gated at all since queue row 1735, so the recorded
  // field is what this step carries - that is the defect the field exists for.
  const id = await p.filed({
    detail: "OWED by row 1643. PR #1797 was rebuilt rather than re-aligned and then closed unmerged.",
    selfLanded: { runId: "job-1", pr: 1797, state: "MERGED" },
  });
  const before = await p.call({ assistantId: "assistant-1", action: "state", id, state: "done", by: "assistant-3" });
  assert.equal(before.status, 400);
  assert.match(String(before.payload.error), /names PR #1797/);
  assert.match(String(before.payload.error), /its landing receipt is RED/);
  assert.match(String(before.payload.error), /rebase the branch and run this again/, "the closed PR's own reason is quoted");
  assert.equal(p.row(id).state, "queued", "nothing was written");

  // 2. THE NEW FIELD: the edit door takes it, and the row now records which PR carried the work.
  const edited = await p.call({ assistantId: "assistant-1", action: "edit", id, supersededBy: 1804 });
  assert.equal(edited.status, 200);
  assert.equal(edited.payload.task.supersededBy, 1804);

  // 3. THE DONE: allowed by the superseding PR's green post-merge receipt, and the note names both numbers.
  const closed = await p.call({ assistantId: "assistant-1", action: "state", id, state: "done", by: "assistant-3" });
  assert.equal(closed.status, 200, `the row closes: ${JSON.stringify(closed.payload.error || "")}`);
  assert.equal(closed.payload.task.state, "done");
  assert.match(String(closed.payload.task.detail), /PR #1797/, "the record names the PR the row carried");
  assert.match(String(closed.payload.task.detail), /PR #1804/, "the record names the PR that landed the work");
  assert.match(String(closed.payload.task.detail), /^rebuilt:/m, "the note reads as the rebuild it was");
  assert.equal(p.row(id).supersededBy, 1804, "the field survives the close on disk");

  // 4. A RED SUPERSEDED RECEIPT IS STILL REFUSED, with its own reason quoted.
  p.receipt(closedRed(1805, "lib/landing-receipt.js is not on main - the superseding branch never landed"));
  const redId = await p.filed({ detail: "PR #1797 was closed unmerged, rebuilt as PR #1805.", supersededBy: 1805 });
  const red = await p.call({ assistantId: "assistant-1", action: "state", id: redId, state: "done", by: "assistant-3" });
  assert.equal(red.status, 400);
  assert.match(String(red.payload.error), /PR #1805/);
  assert.match(String(red.payload.error), /lib\/landing-receipt\.js is not on main/, "the superseded receipt's own reason");
  assert.equal(p.row(redId).state !== "done", true, "a refused done writes nothing");

  // 5. NO SUPERSEDED BY: a row's own RECORDED PR is still judged - a red receipt refuses and a green one closes. A
  // number in the prose alone is not a claim (queue row 1735).
  const plainId = await p.filed({
    detail: "PR #1797 was closed unmerged and nothing else is named.",
    selfLanded: { runId: "job-1", pr: 1797, state: "MERGED" },
  });
  const plain = await p.call({ assistantId: "assistant-1", action: "state", id: plainId, state: "done", by: "assistant-3" });
  assert.equal(plain.status, 400);
  assert.match(String(plain.payload.error), /its landing receipt is RED/);
  assert.doesNotMatch(String(plain.payload.error), /supersededBy/);
  p.receipt(greenPost(1798));
  const greenId = await p.filed({ detail: "PR #1798 MERGED at 3.90.1", selfLanded: { runId: "job-1", pr: 1798, state: "MERGED" } });
  const green = await p.call({ assistantId: "assistant-1", action: "state", id: greenId, state: "done", by: "assistant-3" });
  assert.equal(green.status, 200);
  assert.equal(green.payload.task.state, "done");
  assert.doesNotMatch(String(green.payload.task.detail), /^rebuilt:/m, "an ordinary landing writes no rebuild note");
});

test("the route refuses a supersededBy that is not a pull request number, and abandoned without a reason", async (t) => {
  const p = await panel(t);
  const id = await p.filed();
  const bad = await p.call({ assistantId: "assistant-1", action: "edit", id, supersededBy: "the other one" });
  assert.equal(bad.status, 400);
  assert.match(String(bad.payload.error), /supersededBy/);
  assert.match(String(bad.payload.error), /pull request number/);
  assert.equal(p.row(id).supersededBy, null, "nothing was written");

  const bare = await p.call({ assistantId: "assistant-1", action: "state", id, state: "abandoned", by: "assistant-3" });
  assert.equal(bare.status, 400);
  assert.match(String(bare.payload.error), /abandoned/);
  assert.match(String(bare.payload.error), /reason/);
  assert.equal(p.row(id).state, "queued", "nothing was written");

  const dropped = await p.call({
    assistantId: "assistant-1",
    action: "state",
    id,
    state: "abandoned",
    by: "assistant-3",
    reason: "the deliverable was withdrawn by the reader, so there is nothing to land",
  });
  assert.equal(dropped.status, 200);
  assert.equal(dropped.payload.task.state, "abandoned");
  assert.equal(dropped.payload.task.abandoned.reason, "the deliverable was withdrawn by the reader, so there is nothing to land");
  assert.equal(dropped.payload.task.abandoned.by, "assistant-3");
});
