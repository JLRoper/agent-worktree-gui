// THE ABSENCE A SPAWN AUDIT PRINTS IS A CLAIM, AND A CLAIM EXPIRES (queue row 1803).
//
// MEASURED IN THE LIVE STORE ON 2026-12-31, and these cases are that record. A SPAWN line for row 1722 was journalled
// at 16:13:10.101Z and reconciled 16 seconds later as MISSING: "no job exists for the tree AS aiProviderSharedDb this
// line cut". Its spawn debt had been settled `parked` one second after the line by the boot replay, with the
// evidence-free reason "it names no tree at all" - the same record carried the tree the cut was standing in. A job
// for that row (1a8b07db, status starting) appeared 61 seconds later, so the sentence was false when it printed and
// false when the author acted on it: the author wrote the line again and the second line was refused because row
// 1722 already had a live run. That is the one-live-agent failure the audit exists to prevent, caused by its own
// verdict.
//
// THE CONTRACT THESE CASES PIN, one per acceptance line of the row:
//
//   1. THE RACE: a cut in flight reads "a cut for this tree is in flight and has not recorded its job yet", never
//      "no job exists", and the job that appears moments later is applied by name;
//   2. THE THREE ABSENCES keep three sentences: never existed, existed and ended, and not yet visible;
//   3. THE READ each verdict was taken against is printed with it: the instant of the first read, the instant of the
//      confirming re-read, and the store's own word - settled, or the write it was still holding;
//   4. THE RE-READ: a store that fills between the two reads answers applied, and says it was the re-read that found
//      the job;
//   5. A GENUINE SILENT DROP is still reported as one: a cut that expired with no job behind it is MISSING, the
//      warning still asks for the line again, and its sentence names the cut that was taken.
//
// The records are the live ones (the entry, the debt, the job that appeared later); the store reads are stubs, so
// each case is about the judgment's evidence and its wording, not about a cut, which other suites own.
import assert from "node:assert/strict";
import test from "node:test";

import {
  ABSENCE_ENDED,
  ABSENCE_NEVER,
  ABSENCE_UNSEEN,
  checkCutInFlight,
  cutInFlightOf,
  endedRunOfSpawn,
  readStamp,
  reconcileEntry,
  warningLine,
} from "../lib/assistant/command-audit.js";
import { SPAWN_CUT_WINDOW_MS } from "../lib/spawn-check.js";

const AT = "2026-12-31T16:13:10.101Z";
const READ_AT = Date.parse("2026-12-31T16:13:26.083Z");
const TREE_1113 = "C:/ProjectDevelopment/ai-provider-control/.worktrees/20261231_1113_KEY-741984_aiProviderSharedDb";
const TREE_1114 = "C:/ProjectDevelopment/ai-provider-control/.worktrees/20261231_1114_KEY-741984_aiProviderSharedDb";
const PHRASE = "aiProviderSharedDb";

// The line the reader's own row 1799 landing named, as the live audit store holds it (id e00df5fb30b4aa3dd24c).
const theLine = (over = {}) => ({
  id: "e00df5fb30b4aa3dd24c",
  assistantId: "assistant-2",
  thread: "panel-assistant-2-r5",
  runId: "run_5ec70781008546e6b0732d4758b68af5",
  turn: "d6649e06",
  verb: "spawn",
  raw: "SPAWN AS aiProviderSharedDb KIND turnover BUDGET 2400 ROW 1722 ai-provider-control | Row 1722, the FIRST piece of the sequence",
  parsed: { target: "ai-provider-control", existing: false, from: null, phrase: PHRASE, kind: "turnover", taskId: null, rowId: 1722, prompt: "Row 1722, the FIRST piece of the sequence" },
  at: AT,
  lineIndex: 0,
  occurrence: 0,
  baseline: { jobIds: [] },
  state: "pending",
  ...over,
});

// The debt the boot replay settled one second after the line, with the reason that proves nothing.
const parkedDebt = {
  id: "e924dcd0",
  turnId: "d6649e06",
  thread: "panel-assistant-2-r5",
  at: Date.parse(AT),
  target: "ai-provider-control",
  existing: false,
  from: null,
  outcome: "parked",
  alertId: null,
  jobThread: null,
  tree: TREE_1113,
  branch: "20261231_1113_KEY-741984_aiProviderSharedDb",
  landedAt: "2026-12-31T16:13:11.100Z",
  landedWhy: "it names no tree at all",
};

// The job that appeared a minute later, cut for row 1722 on a LATER line's turn.
const laterJob = {
  id: "1a8b07db",
  thread: "wtgui-row-1722-the-first-piece-of-954b97",
  status: "starting",
  cwd: TREE_1114,
  branch: "20261231_1114_KEY-741984_aiProviderSharedDb",
  queueRow: 1722,
  startedAt: "2026-12-31T16:14:11.573Z",
  origin: { kind: "assistant-spawn", turnId: "43c92306" },
};

const row1722 = { id: 1722, title: "the shared Postgres database for the LLM gateway POC", state: "queued", thread: null, cut: null, worktree: null };

const read = ({ jobs = [], debt = parkedDebt, row = row1722, store = { settling: false, why: null }, now = READ_AT } = {}) => ({
  jobs: () => jobs,
  alerts: () => [],
  journal: () => [],
  row: () => row,
  spawnDebt: () => debt,
  jobsState: () => store,
  now: () => now,
});

test("THE RACE: a cut in flight is not a dropped line, and the job that appears later is applied by name", () => {
  const before = reconcileEntry(theLine(), read({ jobs: [] }));
  assert.equal(before.state, "unresolved", `a cut that has not recorded its job is not a verdict about the line: ${before.state}`);
  assert.match(
    String(before.showed),
    /^a cut for this tree is in flight and has not recorded its job yet/,
    `the sentence says what is true BEFORE anything exists: ${before.showed}`,
  );
  assert.doesNotMatch(String(before.showed), /no job exists/, "never the sentence a genuine drop gets");
  assert.doesNotMatch(warningLine({ ...theLine(), ...before }), /re-issue it or correct it/, "and nothing is asked of the author");
  assert.equal(before.absence, ABSENCE_UNSEEN);

  // 61 seconds later the same line's row carries a job: this is the record the false sentence denied.
  const after = reconcileEntry(theLine(), read({ jobs: [laterJob], now: Date.parse("2026-12-31T16:14:12.000Z") }));
  assert.equal(after.state, "applied", `the job that appeared moments later is the line's run: ${after.state} / ${after.showed}`);
  assert.equal(after.jobId, "1a8b07db");
});

test("THE THREE ABSENCES keep three sentences, and no two of them read alike", () => {
  const old = "2026-12-31T12:00:00.000Z";
  const oldLine = theLine({ at: old });
  const past = Date.parse(old) + SPAWN_CUT_WINDOW_MS + 60_000;

  const never = reconcileEntry(oldLine, read({ jobs: [], debt: null, now: past }));
  assert.equal(never.state, "MISSING");
  assert.equal(never.absence, ABSENCE_NEVER);
  assert.match(String(never.showed), /no job for the tree AS aiProviderSharedDb was ever recorded/, String(never.showed));
  assert.match(warningLine({ ...oldLine, ...never }), / - re-issue it or correct it$/, "a line nothing was ever recorded for still asks");

  const endedJob = {
    id: "9f000001",
    thread: "wtgui-row-1722-previous",
    status: "done",
    cwd: TREE_1113,
    queueRow: 1722,
    startedAt: "2026-12-31T11:30:00.000Z",
    endedAt: "2026-12-31T11:41:00.000Z",
    origin: { kind: "assistant-spawn", turnId: "turn-before" },
  };
  const ended = reconcileEntry(oldLine, read({ jobs: [endedJob], debt: null, now: past }));
  assert.equal(ended.absence, ABSENCE_ENDED);
  assert.match(String(ended.showed), /^a job for the tree AS aiProviderSharedDb existed and ended: job 9f000001/, String(ended.showed));
  assert.match(String(ended.showed), /it started before this line, so it is not this line's cut/, "and names why it is not this line's work");

  const unseen = reconcileEntry(theLine(), read({ debt: { ...parkedDebt, outcome: null, tree: null, branch: null, landedAt: null, landedWhy: null } }));
  assert.equal(unseen.state, "unresolved");
  assert.equal(unseen.absence, ABSENCE_UNSEEN);
  assert.match(String(unseen.showed), /a job for the tree AS aiProviderSharedDb is not yet visible/, String(unseen.showed));
  assert.match(String(unseen.showed), /not yet resolved/, "the cut's own clock keeps its word");

  const sentences = [never.showed, ended.showed, unseen.showed].map(String);
  assert.equal(new Set(sentences).size, 3, "three absences, three sentences");
  for (const one of sentences) assert.doesNotMatch(one, /no job exists for /, "none of them is the old one-word sentence");
});

test("THE READ a verdict was taken against is printed with it, and the store says whether it is settling", () => {
  const settling = reconcileEntry(theLine(), read({ debt: { ...parkedDebt, outcome: null, tree: null, branch: null, landedAt: null, landedWhy: null }, store: { settling: true, why: "a write is armed, inside its debounce window" } }));
  assert.match(String(settling.showed), /the job store was read at 2026-12-31 16:13:26Z and re-read once at 2026-12-31 16:13:26Z/, String(settling.showed));
  assert.match(String(settling.showed), /and the store is settling \(a write is armed/, "the store's own state rides the verdict");
  assert.equal(settling.reads, 2, "two reads: the one taken and the one that confirmed it");
  assert.equal(settling.readAt, "2026-12-31T16:13:26.083Z");
  assert.equal(settling.reReadAt, "2026-12-31T16:13:26.083Z");
  assert.equal(settling.storeState, "settling: a write is armed, inside its debounce window");

  const settled = reconcileEntry(theLine({ at: "2026-12-31T12:00:00.000Z" }), read({ jobs: [], debt: null, now: Date.parse("2026-12-31T12:30:00.000Z") }));
  assert.match(String(settled.showed), /and the store is settled/, "a settled store says settled");
  for (const one of [settling, settled]) assert.match(String(one.showed), /read at .* and re-read once at /, "every absence carries its read");

  // The sentence is built by one function, so a caller cannot print a verdict without its evidence.
  assert.match(readStamp(READ_AT, READ_AT, 3, { settling: false }), /held 3 jobs, and the store is settled/);
  assert.match(readStamp(READ_AT, READ_AT, 1, null), /held 1 job, and the store did not report its own write state/);
});

test("THE RE-READ: a store that fills between the two reads answers applied and says the re-read found it", () => {
  let calls = 0;
  const out = reconcileEntry(theLine(), {
    ...read({}),
    jobs: () => {
      calls += 1;
      return calls === 1 ? [] : [laterJob];
    },
  });
  assert.equal(calls, 2, "the store was read twice before the verdict");
  assert.equal(out.state, "applied", `a job found on the re-read is the line's run: ${out.state} / ${out.showed}`);
  assert.equal(out.jobId, "1a8b07db");
  assert.match(String(out.showed), /found on the re-read at 2026-12-31 16:13:26Z/, String(out.showed));
  assert.equal(out.reads, 2);
});

test("a cut the ROW records is applied, and the pure lookup still reads it as a cut that was taken", () => {
  const cutRow = { ...row1722, cut: { tree: TREE_1113, branch: "20261231_1113_KEY-741984_aiProviderSharedDb", thread: "wtgui-row-1722-the-first-piece-of-954b97", runId: "run-not-in-store", at: "2026-12-31T16:13:18.000Z" } };
  // The row's receipt is written AT the cut, so the line whose row carries one was carried out - that is the more
  // specific answer and it stays (queue row 1369).
  const out = reconcileEntry(theLine(), read({ jobs: [], debt: null, row: cutRow }));
  assert.equal(out.state, "applied", `a recorded cut is the line's own act: ${out.state} / ${out.showed}`);
  assert.match(String(out.showed), /row #1722 records the cut into /, String(out.showed));
  // The pure lookup still names it as a cut whose run is not in the store, which is what the in-flight sentence
  // quotes when the row receipt is not claimable (a receipt older than the line, a refused one, an undated one).
  const evidence = cutInFlightOf({ row: cutRow, jobs: [] });
  assert.match(String(evidence?.why), /no live run stands on it/, String(evidence?.why));
});

test("a row reading RUNNING with no run on its thread is in flight", () => {
  const runningRow = { ...row1722, state: "running", startedAt: "2026-12-31T16:13:14.000Z", thread: "wtgui-row-1722-the-first-piece-of-954b97" };
  const out = reconcileEntry(theLine(), read({ jobs: [], debt: null, row: runningRow }));
  assert.equal(out.state, "unresolved");
  assert.match(String(out.showed), /row #1722 reads running since 2026-12-31 16:13:14Z/, String(out.showed));
});

test("a debt that PROVES a landing is applied, and a settlement that proves nothing is not", () => {
  const landed = reconcileEntry(theLine(), read({ jobs: [], debt: { ...parkedDebt, outcome: "landed", landedWhy: "its PR #1823 reads MERGED" } }));
  assert.equal(landed.state, "applied", `work proved on main needs no job in the store: ${landed.state} / ${landed.showed}`);
  assert.match(String(landed.showed), /reads MERGED/);
  assert.equal(landed.cutTree, TREE_1113);

  // The measured settlement: "it names no tree at all" while the record names the tree. It settles nothing.
  assert.equal(checkCutInFlight({ entry: theLine(), debt: parkedDebt, row: row1722, jobs: [], now: READ_AT })?.fresh, true);
});

test("A GENUINE SILENT DROP: a cut that expired with no job is still reported as one, with the cut it took", () => {
  const late = Date.parse(AT) + SPAWN_CUT_WINDOW_MS + 60_000;
  const out = reconcileEntry(theLine(), read({ jobs: [], now: late }));
  assert.equal(out.state, "MISSING", `a cut whose claim expired with nothing behind it is a drop: ${out.state}`);
  assert.equal(out.absence, ABSENCE_NEVER);
  assert.match(String(out.showed), /^no job for the tree AS aiProviderSharedDb was ever recorded/, String(out.showed));
  assert.match(String(out.showed), /although a cut for it was taken and has not recorded a job/, "and it names the cut that was taken");
  assert.match(String(out.showed), /and the store is settled/, "with the read that proves it was read");
  assert.match(warningLine({ ...theLine(), ...out }), / - re-issue it or correct it$/, "a silent drop still asks for the line again");
});

test("the pure cut and ended lookups answer only on their own evidence", () => {
  assert.equal(cutInFlightOf({ debt: { outcome: "failed", tree: TREE_1113 }, jobs: [] }), null, "a failed cut answered: it is not in flight");
  assert.equal(cutInFlightOf({ debt: { outcome: "skipped", tree: TREE_1113 }, jobs: [] }), null, "a skipped cut answered too");
  assert.equal(cutInFlightOf({ debt: null, row: row1722, jobs: [] }), null, "a quiet row and no debt say nothing");
  assert.equal(cutInFlightOf({ debt: { outcome: "job", tree: TREE_1113, jobThread: "wtgui-live" }, jobs: [{ id: "j1", status: "running", thread: "wtgui-live" }] }), null, "a debt whose run is live has answered");

  const ended = endedRunOfSpawn({ jobs: [laterJob, { id: "done-1", status: "done", thread: "wtgui-live", queueRow: 1722, endedAt: "2026-12-31T12:00:00.000Z" }], rowId: 1722, entry: theLine() });
  assert.equal(ended?.id, "done-1", "a LIVE job is never the ended one");
});
