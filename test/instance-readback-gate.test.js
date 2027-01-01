// A ROW WHOSE DELIVERABLE IS AN INSTANCE CANNOT BE CLOSED, AND THIS IS THE SHAPE THAT LETS IT (queue row 1775).
//
// MEASURED ON ROW 1741, WHICH HAD GENUINELY FINISHED. Its deliverable is five workflow rows imported onto the DEV n8n
// instance - nothing in a repository - and its done was refused with "#1741 is refused for MISSING LANDING EVIDENCE: it
// records no reviewPr, no selfLanded.pr and no landing receipt written for row 1741". All three of those are a pull
// request or a receipt about one, so the row could never be closed honestly while the work was done.
//
// THE FOURTH SHAPE IS A NAMED, RE-CHECKABLE INSTANCE READ-BACK, recorded on the row: the system, the objects touched
// with their version or signature, the moment of measurement, and the command or route that reproduces it - so a later
// reader RUNS the read rather than trusting the sentence. The shape is accepted only where the row itself says
// `deliverable: "instance"` (never inferred from `project` or `kind`, which both read as repository work on row 1741:
// project `n8n-workflow`, kind `turnover`).
//
// WHAT THIS FILE PINS, in the order the brief asks for:
//
//   1. an instance-only row carrying a read-back CLOSES, and the note it records names the system, the objects, the
//      moment and the command;
//   2. an instance-only row with nothing REFUSES, and the sentence names the read-back and its four facts;
//   3. a repository row with no PR REFUSES exactly as it did, in the same words, and the new shape does not appear in
//      that sentence at all;
//   4. a repository row carrying only an instance read-back REFUSES too - the shape cannot be smuggled across kinds.
//
// AND NOTHING ELSE MOVED: a repo row with a green named PR still closes with a stray read-back on it (the merge-shaped
// close proves what it proved), an instance row that also names a PR still has that PR judged, a research row that
// names no landing still closes untouched, and the reader is still never blocked.
//
// The guard is pure, so the four fixtures are pinned without a panel; the route proof at the end drives the real
// `POST /api/assistant/queue` door, because a door that answers 200 over a write that never happened is the defect
// this board keeps re-learning.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import {
  declaresInstanceDeliverable,
  deliverableOf,
  doneReceiptRefusal,
  instanceReadbackOf,
  normDeliverable,
  normInstanceReadback,
  readbackMissing,
  writeReceipt,
} from "../lib/landing-receipt.js";

const MERGED_AT = "5".repeat(40);
const TESTED_AT = "6".repeat(40);
const PANEL_REPO = "JLRoper/agent-worktree-gui";

// THE READ-BACK ROW 1741 OWES, in the shape the brief states it: the system, the objects with their version, the
// moment, and the command that reproduces the read. The command carries no key - a read-back is a route, not a secret.
const READBACK = {
  system: "DEV n8n instance (n8n.prog.sefl.com)",
  objects: [
    { ref: "poc-stage-1", version: "v7 / updatedAt 2027-01-01T11:40:12.000Z" },
    { ref: "poc-stage-2", version: "v4 / updatedAt 2027-01-01T11:41:03.000Z" },
    { ref: "poc-stage-3", version: "v6 / updatedAt 2027-01-01T11:41:55.000Z" },
    { ref: "poc-stage-4-parity", version: "v3 / updatedAt 2027-01-01T11:42:31.000Z" },
  ],
  at: "2027-01-01T11:45:00.000Z",
  command:
    "curl -s -H \"X-N8N-API-KEY: $N8N_KEY\" https://n8n.prog.sefl.com/api/v1/workflows?limit=250 | jq -r '.data[] | select(.name|startswith(\"poc-stage\")) | \"\\(.name) v\\(.versionId) \\(.updatedAt)\"'",
};

// The row the case documents: its deliverable is the DEV instance, and its prose quotes no pull request at all.
const instanceRow = (extra = {}) => ({
  id: 1741,
  title: "Import the four stage documents onto their DEV rows",
  detail: "THE ACT, once the reader authorises the DEV writes: PUT each of the four committed documents onto its DEV row and read each one back.",
  deliverable: "instance",
  ...extra,
});

// A repository row that records no landing of its own and quotes a PR as the case it documents (the row 1735 shape).
const quotingRow = (extra = {}) => ({
  id: 1751,
  title: "LANDING: the done gate keys a row on a PR quoted in its detail",
  detail: "MEASURED on row 1735: its detail quotes PR #86 as the case it documents, and its own landing was PR #1835.",
  ...extra,
});

const greenPost = (pr, extra = {}) => ({
  schema: "landing-receipt/2",
  phase: "post",
  pr,
  repo: PANEL_REPO,
  url: `https://github.com/${PANEL_REPO}/pull/${pr}`,
  state: "MERGED",
  ok: true,
  at: "2026-12-31T22:35:59.297Z",
  tested_sha: TESTED_AT,
  merge_commit: MERGED_AT,
  reds: [],
  ...extra,
});
const redPost = (pr, message) => ({
  ...greenPost(pr),
  ok: false,
  reds: [{ kind: "file", path: "lib/landing-receipt.js", message }],
});

// ---- FIXTURE 1: an instance-only row carrying a read-back CLOSES ------------------------------------------------

test("FIXTURE 1: an instance-only row carrying a read-back closes, and the note names the system, objects, moment and command", () => {
  const row = instanceRow({ instanceReadback: READBACK });
  const closed = doneReceiptRefusal({ row, by: "assistant-2", receipts: [] });
  assert.equal(closed.ok, true, "the row closes on the read-back it records");
  assert.equal(closed.instance.system, READBACK.system, "the read-back travels with the close");
  assert.equal(closed.instance.objects.length, 4, "every object the row read back is recorded");
  assert.equal(closed.instance.at, "2027-01-01T11:45:00.000Z", "the moment is normalised to an ISO instant");
  assert.match(closed.note, /^instance read-back: /, "the note reads as the shape it closed on");
  assert.match(closed.note, /DEV n8n instance/, "the note names the system");
  assert.match(closed.note, /poc-stage-1/, "the note names the objects");
  assert.match(closed.note, /v7 \/ updatedAt/, "each object's version, as it was measured");
  assert.match(closed.note, /and 1 more/, "a fourth object is counted rather than dropped");
  assert.match(closed.note, /measured 2027-01-01T11:45:00.000Z/, "the note names the moment");
  assert.match(closed.note, /reproduced by: curl -s -H/, "the note hands a later reader the command to re-run");
  assert.match(closed.note, /re-run that command to check it/, "and says what the command is for");

  // A row that names an instance AND a pull request still has that PR judged: this shape widened nothing about merges.
  const withGreenPr = doneReceiptRefusal({ row: instanceRow({ instanceReadback: READBACK, reviewPr: `${PANEL_REPO}#1835` }), by: "assistant-2", receipts: [greenPost(1835)] });
  assert.equal(withGreenPr.ok, true, "a green named PR does not stop the instance close");
  const withRedPr = doneReceiptRefusal({ row: instanceRow({ instanceReadback: READBACK, reviewPr: `${PANEL_REPO}#1835` }), by: "assistant-2", receipts: [redPost(1835, "the merge does not carry the tested tree")] });
  assert.equal(withRedPr.ok, false, "a named PR's red receipt still refuses the close, read-back or not");
  assert.match(withRedPr.error, /its landing receipt is RED/, "and the sentence is the PR one, unchanged");
});

test("FIXTURE 1b: a read-back missing any one of its four facts is not the shape, and the door says which fact", () => {
  const noCommand = { ...READBACK, command: "" };
  const refused = doneReceiptRefusal({ row: instanceRow({ instanceReadback: noCommand }), by: "assistant-2", receipts: [] });
  assert.equal(refused.ok, false, "three facts are not a read-back");
  assert.match(refused.error, /the read-back it carries is incomplete/, "the sentence says the proof is incomplete");
  assert.match(refused.error, /COMMAND or route that reproduces the read/, "and names the fact that is missing");

  assert.deepEqual(readbackMissing(READBACK), [], "a complete read-back is missing nothing");
  assert.match(readbackMissing({ ...READBACK, system: "" })[0], /the SYSTEM it was read from/);
  assert.match(readbackMissing({ ...READBACK, objects: [{ ref: "poc-stage-1" }] })[0], /a VERSION OR SIGNATURE for `poc-stage-1`/);
  assert.match(readbackMissing({ ...READBACK, at: "sometime yesterday" })[0], /the MOMENT of measurement/);
  assert.equal(normInstanceReadback(READBACK).system, READBACK.system, "the schema reads a complete one");
  assert.equal(normInstanceReadback({ system: "x" }), null, "and reads a partial one as nothing at all");
});

// ---- FIXTURE 2: an instance-only row with nothing REFUSES, naming the read-back ---------------------------------

test("FIXTURE 2: an instance-only row with no read-back is refused for MISSING LANDING EVIDENCE, naming the read-back", () => {
  const refused = doneReceiptRefusal({ row: instanceRow(), by: "assistant-2", receipts: [] });
  assert.equal(refused.ok, false, "a declared instance row does not close on nothing");
  assert.match(refused.error, /^#1741 is refused for MISSING LANDING EVIDENCE: /, "the same opening words as the repository refusal");
  assert.match(refused.error, /NAMED, RE-CHECKABLE INSTANCE READ-BACK/, "the sentence names the shape it needs");
  assert.match(refused.error, /it records none/, "and says the row records none");
  assert.match(refused.error, /the SYSTEM the work landed in/, "the four facts are named, system first");
  assert.match(refused.error, /the OBJECTS touched with their version or signature/);
  assert.match(refused.error, /the MOMENT of measurement/);
  assert.match(refused.error, /the COMMAND or route that reproduces the read/);
  assert.match(refused.error, /"instanceReadback":\{"system"/, "the refusal hands back the write that settles it");
  assert.match(refused.error, /and close the row again$/);
  // A row that declares an INSTANCE and quotes a PR is not answered by the quoted number either: its shape is the
  // read-back, and the quoted number is a citation as it is everywhere else.
  const quoted = doneReceiptRefusal({ row: instanceRow({ detail: "PR #86 was closed unmerged, and this row landed nothing in a repository." }), by: "assistant-2", receipts: [] });
  assert.equal(quoted.ok, false);
  assert.match(quoted.error, /NAMED, RE-CHECKABLE INSTANCE READ-BACK/);
});

// ---- FIXTURE 3: a repository row with no PR REFUSES exactly as today -------------------------------------------

test("FIXTURE 3: a repository row with no PR is refused in exactly the words it was, and the new shape never enters it", () => {
  const refused = doneReceiptRefusal({ row: quotingRow(), by: "assistant-2", receipts: [] });
  assert.equal(refused.ok, false);
  // THE SAME SENTENCE, BY ITS OWN OPENING: the three records a landing can be proved by, and the quoted number that is
  // not one of them. A regression in the wording reds here, which is the point of pinning it.
  assert.match(
    refused.error,
    /^#1751 is refused for MISSING LANDING EVIDENCE: it records no reviewPr, no selfLanded\.pr and no landing receipt written for row 1751\. Its detail quotes PR #86, and a number quoted in prose is a citation, not a landing/,
    "the repository refusal is word for word what it was",
  );
  assert.match(refused.error, /POST \/api\/assistant\/queue \{"action":"edit","id":1751,"reviewPr":"<owner>\/<repo>#<n>"\}/);
  assert.match(refused.error, /npm run verify:landing -- <pr> --row 1751/);
  assert.doesNotMatch(refused.error, /instance/i, "the fourth shape is not offered to a repository row");
  // AND A ROW THAT QUOTES NOTHING STILL CLOSES UNTOUCHED, so a research row is unaffected exactly as before.
  assert.equal(doneReceiptRefusal({ row: { id: 9, title: "research: read the reaper", reason: "answered, nothing to land" }, by: "assistant-2", receipts: [] }), null);
  // The reader is never blocked, in either shape.
  assert.equal(doneReceiptRefusal({ row: instanceRow(), by: "reader", receipts: [] }), null);
  assert.equal(doneReceiptRefusal({ row: quotingRow(), by: "reader", receipts: [] }), null);
});

// ---- FIXTURE 4: a repository row carrying only an instance read-back REFUSES -----------------------------------

test("FIXTURE 4: a repository row carrying only an instance read-back is refused - the shape cannot cross kinds", () => {
  // The row does not declare `deliverable: "instance"`, records no PR and quotes none. Before this shape existed such a
  // row would have closed untouched; now the read-back is SEEN and refused rather than read as proof.
  const repoRow = (extra = {}) => ({
    id: 1752,
    title: "LANDING: the library's receipt key is the repository and the number",
    detail: "the row's own repository is named in lib/landing-receipt.js, and the work is a commit on main",
    ...extra,
  });
  const stray = instanceReadbackOf(repoRow({ instanceReadback: READBACK }));
  assert.equal(stray.present, true, "the field is seen even though the row does not declare the kind");
  assert.ok(stray.value, "and it is a complete read-back - it is refused for its kind, not for its shape");
  const refused = doneReceiptRefusal({ row: repoRow({ instanceReadback: READBACK }), by: "assistant-2", receipts: [] });
  assert.equal(refused.ok, false, "a repository row does not close on an instance read-back");
  assert.match(refused.error, /^#1752 is refused for MISSING LANDING EVIDENCE: /);
  assert.match(refused.error, /it records an instance read-back for DEV n8n instance/, "the sentence names what it found");
  assert.match(refused.error, /does not declare `deliverable: "instance"`/, "and why the shape cannot close it");
  assert.match(refused.error, /"reviewPr":"<owner>\/<repo>#<n>"/, "and hands back the write a repository row needs");
  // A row that says in so many words that it delivers a repository is refused the same way: the declaration is read,
  // not assumed, and "repo" is not a synonym for "silent".
  assert.equal(doneReceiptRefusal({ row: repoRow({ deliverable: "repo", instanceReadback: READBACK }), by: "assistant-2", receipts: [] }).ok, false);
  // A ROW THAT ALSO QUOTES A PR IS REFUSED IN THE OLDER WORDS, and it is refused either way: the quoted number is
  // still a citation, so the read-back never becomes the answer just because the prose mentions a pull request.
  const both = doneReceiptRefusal({ row: quotingRow({ instanceReadback: READBACK }), by: "assistant-2", receipts: [] });
  assert.equal(both.ok, false);
  assert.match(both.error, /it records no reviewPr, no selfLanded\.pr and no landing receipt written for row 1751/);
  // THE MERGE-SHAPED CLOSE IS UNCHANGED: a repository row that DID land its PR closes on the receipt, and a read-back
  // it happens to carry neither helps nor wedges it - a green merge is still proved by the merge.
  assert.equal(
    doneReceiptRefusal({ row: quotingRow({ reviewPr: `${PANEL_REPO}#1835`, instanceReadback: READBACK }), by: "assistant-2", receipts: [greenPost(1835)] }),
    null,
    "a green named PR closes the row exactly as it did",
  );
});

test("the declaration is the row's own word: neither project nor branch kind can stand in for it", () => {
  // ROW 1741'S OWN SHAPE, and the reason the declaration is a named field: its project is a repository and its kind is
  // a turnover tree, both of which read as repository work - and its deliverable is the DEV instance all the same.
  const measured = { id: 1741, project: "n8n-workflow", kind: "turnover", title: "import the four documents onto DEV" };
  assert.equal(deliverableOf(measured), null, "a project and a kind declare nothing");
  assert.equal(declaresInstanceDeliverable(measured), false, "so the fourth shape is not offered to it");
  assert.equal(doneReceiptRefusal({ row: { ...measured, detail: "PR #87 MERGED at 861a73d, and the DEV half is still owed" }, by: "assistant-2", receipts: [] }).ok, false);
  // The word itself, in the spellings a person or a script sends.
  assert.equal(normDeliverable("instance"), "instance");
  assert.equal(normDeliverable("Instance"), "instance");
  assert.equal(normDeliverable("instance-readback"), "instance");
  assert.equal(normDeliverable("repo"), "repo");
  assert.equal(normDeliverable("repository"), "repo");
  assert.equal(normDeliverable("banana"), null);
  assert.equal(normDeliverable(""), null);
  assert.equal(normDeliverable(undefined), null);
});

// ---- the route: the four fixtures through the real POST door ---------------------------------------------------

async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-instance-readback-"));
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
    const added = assistant.queueMutate("assistant-1", "add", { title: "a row whose deliverable is an instance", ...fields }, { by: "assistant-2" });
    assert.equal(added.ok, true);
    return added.task.id;
  };
  const receipt = (doc) => assert.equal(writeReceipt(dir, doc).ok, true, `receipt for PR ${doc.pr} was written`);
  return { assistant, call, row, filed, receipt, dir };
}

test("the route closes an instance row on its read-back, and refuses the three shapes it must still refuse", async (t) => {
  const p = await panel(t);

  // 1. THE ROW THE CASE IS ABOUT: declare the kind, record the read-back, close it.
  const id = await p.filed({ detail: "THE ACT: PUT each of the four committed documents onto its DEV row and read each one back." });
  const declared = await p.call({ assistantId: "assistant-1", action: "edit", id, deliverable: "instance" });
  assert.equal(declared.status, 200, `the declaration is writable: ${JSON.stringify(declared.payload.error || "")}`);
  assert.equal(declared.payload.task.deliverable, "instance");
  const recorded = await p.call({ assistantId: "assistant-1", action: "edit", id, instanceReadback: READBACK });
  assert.equal(recorded.status, 200, `the read-back is writable: ${JSON.stringify(recorded.payload.error || "")}`);
  assert.equal(recorded.payload.task.instanceReadback.objects.length, 4, "the door reports the read-back it stored");
  // THE FILE, not only the response: a door that answers 200 over a write that never happened is the defect here.
  assert.equal(p.row(id).instanceReadback.system, READBACK.system, "the read-back is on the row on disk");
  assert.equal(p.row(id).deliverable, "instance", "and so is the declaration");

  const closed = await p.call({ assistantId: "assistant-1", action: "state", id, state: "done", by: "assistant-2" });
  assert.equal(closed.status, 200, `the row closes: ${JSON.stringify(closed.payload.error || "")}`);
  assert.equal(closed.payload.task.state, "done");
  assert.match(String(closed.payload.task.detail), /^instance read-back: /m, "the close records the shape it landed on");
  assert.match(String(closed.payload.task.detail), /poc-stage-1/, "with the objects it read back");
  assert.match(String(closed.payload.task.detail), /re-run that command to check it/, "and the command a reader re-runs");
  assert.equal(p.row(id).state, "done", "the state is on the row on disk");
  assert.equal(p.row(id).instanceReadback.at, "2027-01-01T11:45:00.000Z", "the read-back survives the close");

  // 2. AN INSTANCE ROW WITH NOTHING IS REFUSED, and nothing is written.
  const bare = await p.filed({ detail: "five workflow rows, imported onto DEV" });
  await p.call({ assistantId: "assistant-1", action: "edit", id: bare, deliverable: "instance" });
  const refusedBare = await p.call({ assistantId: "assistant-1", action: "state", id: bare, state: "done", by: "assistant-2" });
  assert.equal(refusedBare.status, 400);
  assert.match(String(refusedBare.payload.error), /MISSING LANDING EVIDENCE/);
  assert.match(String(refusedBare.payload.error), /NAMED, RE-CHECKABLE INSTANCE READ-BACK/);
  assert.equal(p.row(bare).state, "queued", "a refused done writes nothing");

  // 3. A REPOSITORY ROW CARRYING ONLY A READ-BACK IS REFUSED, through the same door.
  const repo = await p.filed({ detail: "the library landed in the panel's repository, and this row names no PR" });
  const wroteStray = await p.call({ assistantId: "assistant-1", action: "edit", id: repo, instanceReadback: READBACK });
  assert.equal(wroteStray.status, 200, "the door stores it, so the gate can SEE it and refuse it");
  const refusedRepo = await p.call({ assistantId: "assistant-1", action: "state", id: repo, state: "done", by: "assistant-2" });
  assert.equal(refusedRepo.status, 400);
  assert.match(String(refusedRepo.payload.error), /records an instance read-back/);
  assert.match(String(refusedRepo.payload.error), /does not declare `deliverable: "instance"`/);
  assert.equal(p.row(repo).state, "queued", "and nothing was written");

  // 4. A REPOSITORY ROW THAT QUOTES A PR IS REFUSED IN THE SAME WORDS AS BEFORE.
  const quoted = await p.filed({ detail: "MEASURED on row 1735: its detail quotes PR #86 as the case it documents." });
  const refusedQuoted = await p.call({ assistantId: "assistant-1", action: "state", id: quoted, state: "done", by: "assistant-2" });
  assert.equal(refusedQuoted.status, 400);
  assert.match(
    String(refusedQuoted.payload.error),
    /it records no reviewPr, no selfLanded\.pr and no landing receipt written for row \d+/,
    "the repository refusal is the sentence it always was",
  );
  assert.doesNotMatch(String(refusedQuoted.payload.error), /instance/i);

  // 5. THE DOORS REFUSE BY NAME: a partial read-back and a word that is neither kind, with nothing written.
  const partial = await p.call({ assistantId: "assistant-1", action: "edit", id: bare, instanceReadback: { system: "DEV n8n", objects: [{ ref: "poc-stage-1", version: "v7" }] } });
  assert.equal(partial.status, 400);
  assert.match(String(partial.payload.error), /an instance read-back needs four facts/);
  assert.match(String(partial.payload.error), /MOMENT of measurement/, "the door names the facts that are missing");
  assert.match(String(partial.payload.error), /COMMAND or route/);
  assert.equal(p.row(bare).instanceReadback, null, "a refused read-back writes nothing");
  const badWord = await p.call({ assistantId: "assistant-1", action: "edit", id: bare, deliverable: "banana" });
  assert.equal(badWord.status, 400);
  assert.match(String(badWord.payload.error), /a deliverable is "instance".*or "repo"/);
  assert.equal(p.row(bare).deliverable, "instance", "the refused word left the declaration alone");

  // 6. AND THE PR-SHAPED CLOSE IS STILL PROVED: a green post-merge receipt for the PR the row names closes it, with no
  // read-back anywhere, exactly as row 1576's gate has always required.
  p.receipt(greenPost(1835));
  const landed = await p.filed({ detail: "landed by PR #1835", reviewPr: `${PANEL_REPO}#1835` });
  const closedLanded = await p.call({ assistantId: "assistant-1", action: "state", id: landed, state: "done", by: "assistant-2" });
  assert.equal(closedLanded.status, 200, `a proved merge still closes: ${JSON.stringify(closedLanded.payload.error || "")}`);
  assert.equal(p.row(landed).state, "done");
});
