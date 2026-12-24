// THE SESSIONS A CARD WENT THROUGH ARE DRAWN, NOT ONLY COUNTED (queue row 1333).
//
// Row 1331 landed the recorded per-session spend and the chip total: queueTaskTally sums every recorded session that
// is not a current one and its hover says how much of the total those sessions hold. The reader's second requirement
// never reached that worker: they want to SEE the detached sessions under the live and finished session rows, because
// the chip says what a card cost while these rows say how many sessions it went through.
//
// So the card draws one dim record row per sessionSpend entry that is not any thread's current session. A record row
// is a RECORD and must not read as an agent: it carries no mark, no pill, no press and no live wording, and it can
// only ever say its own figure, its thread and how long ago its `at` stamp was written. The current session is
// deliberately absent from these rows - it is already drawn as its thread's live or finished row.
//
// CASE 1 FAILS ON THE TREE BEFORE THE FIX: the card draws the two agent rows and not one record row, so the count is
// zero and every assertion below is unreachable until the rows exist.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { queueCardsSource, sliceBetween, sliceRegions } from "../tools/panel-testkit.mjs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const statsRow = read("../public/board/stats-row.js");
const region = sliceRegions(queueCardsSource(), "the queue sub-tab");

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
// The page's own dollar formatter, sliced out of public/board/stats-row.js, so this file cannot drift from the card on "$1.00".
const fmtUsd = new Function(`${sliceBetween(statsRow, "function fmtUsd(usd) {", "// What this session has spent", "public/board/stats-row.js")}; return fmtUsd;`)();

const build = () => {
  const state = { settings: { taskPriceLimitUsd: 10 } };
  const api = new Function(
    "esc",
    "fmtUsd",
    "assistantIds",
    "sessionById",
    "assistantThreadName",
    "state",
    `${region}
return { taskCardHtml };`,
  )(esc, fmtUsd, () => ["assistant-3"], (id) => ({ id, name: `Assistant ${id}` }), (t) => t, state);
  return { full: (row, jobs = new Map(), own = "assistant-3") => api.taskCardHtml(row, "full", { own, jobs }) };
};

// One session's job record as GET /api/jobs serves it, for the thread the card is still attached to.
const sessionJob = ({ id = "45bf7e2b", thread, sessionId = null, cost = null }) => ({
  id,
  thread,
  sessionId: sessionId || thread,
  status: "done",
  startedAt: "2026-12-20T09:00:00.000Z",
  endedAt: "2026-12-20T09:04:00.000Z",
  durationMs: 240000,
  tokens: { total: 1200, input: 1000, output: 200 },
  stats: cost === null ? { input_tokens: 1000, output_tokens: 200 } : { input_tokens: 1000, output_tokens: 200, cost_usd: cost, cost_estimated: false },
});

const task = (over = {}) => ({ id: 1333, title: "a card draws the sessions it went through", state: "done", files: [], ...over });

// Each drawn record row, from its opening div to the close of that div: the markup of ONE row, so an assertion about
// "no press" is about that row and not about the card around it.
function spentRows(markup) {
  const open = '<div class="as-task-agent as-task-spent';
  const out = [];
  let at = markup.indexOf(open);
  while (at >= 0) {
    const end = markup.indexOf("</div>", at);
    out.push(markup.slice(at, end));
    at = markup.indexOf(open, end);
  }
  return out;
}
const summaryLine = (markup) => (markup.match(/<div class="as-task-spent-more[^>]*>[\s\S]*?<\/div>/) || [])[0] || "";
const textOf = (row) => row.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

test("a detached session is drawn as a dim record row with its figure, its thread and its stamp", () => {
  const { full } = build();
  const jobs = new Map([["wtgui-live", sessionJob({ thread: "wtgui-live", cost: 0.5 })]]);
  const spend = [
    { thread: "wtgui-detached-a", sessionId: "s-a", usd: 1.25, estimated: true, at: "2026-12-20T10:00:00.000Z" },
    { thread: "wtgui-detached-b", sessionId: "s-b", usd: 0.4, estimated: false, at: "2026-12-20T11:00:00.000Z" },
  ];
  const markup = full(task({ threads: ["wtgui-live"], sessionSpend: spend }), jobs);
  const rows = spentRows(markup);
  assert.equal(rows.length, 2, "one drawn row per recorded session that is not a current one");
  const [first, second] = rows;
  // THE FIGURE, ITS THREAD AND ITS STAMP, on the row a reader sees: the session's own usd, the thread it belonged to,
  // and how long ago its `at` stamp was written (the exact stamp is the row's own hover).
  assert.match(textOf(first), /~\$1\.25/, "the session's own figure, with the tilde its estimate was recorded with");
  assert.match(textOf(first), /wtgui-detached-a/, "the thread the session belonged to");
  assert.match(textOf(first), /\b\d+(s|m|h|d) ago\b/, "how long ago it was last seen, from its at stamp");
  assert.match(first, /title="[^"]*2026-12-20T10:00:00\.000Z/, "the exact stamp is in the row's own hover");
  assert.match(textOf(second), /\$0\.40/, "a non-estimated record prints no tilde");
  assert.match(textOf(second), /wtgui-detached-b/);
  // THE DIM CLASS, and nothing that could be pressed or read as a live agent: no press, no role, no focus, no mark,
  // no pill and no live wording on the row.
  for (const row of rows) {
    assert.match(row, /class="as-task-agent as-task-spent[^"]*is-none/, "the row carries its dim record class");
    assert.match(row, /style="opacity:\.\d+/, "and it dims itself, visibly under a live or just-finished row");
    assert.doesNotMatch(row, /data-as-qopen|data-as-qact|data-as-qreattach|role=|tabindex/, "a record is not a control");
    assert.doesNotMatch(row, /as-agent-mark|pill|spinner|running|so far/, "no live dot, no pill, no spinner, no live wording");
  }
  assert.doesNotMatch(textOf(rows[0]), /\brunning\b/, "the row cannot be read as an agent that is going");
  assert.match(rows[0], /no transcript/, "with no transcript link on the record, the row says so instead of drawing a dead link");
  // The current session of the attached thread is still drawn as its own agent row, and not as a record.
  assert.match(markup, /data-as-qopen="wtgui-live"/, "the live session keeps its press and its ordinary row");
});

test("a record that is a thread's current session draws no greyed row, because that session is already a row", () => {
  const { full } = build();
  const jobs = new Map([["wtgui-reused", sessionJob({ thread: "wtgui-reused", sessionId: "s2-current", cost: 0.65 })]]);
  const row = task({
    threads: ["wtgui-reused"],
    sessionSpend: [
      { thread: "wtgui-reused", sessionId: "s2-current", usd: 0.65, estimated: false, at: "2026-12-20T11:00:00.000Z" },
    ],
  });
  const markup = full(row, jobs);
  assert.equal(spentRows(markup).length, 0, "the session the thread is on now is not drawn twice");
  assert.match(markup, /data-as-qopen="wtgui-reused"/, "it is drawn as the thread's own row, once");
  // THE SAME RULE, WITH NO JOB RECORD: a thread the job store has nothing for is its own current session key (the
  // notion queueTaskTally counts by), so a record written against that thread is current too and draws no row.
  const bare = full(task({ threads: ["wtgui-bare"], sessionSpend: [{ thread: "wtgui-bare", sessionId: "wtgui-bare", usd: 0.2, estimated: false }] }), new Map());
  assert.equal(spentRows(bare).length, 0, "a thread with no job record is current under its own id, and draws no row");
});

test("more than three recorded sessions draw three rows and a fourth line that summarises the rest", () => {
  const { full } = build();
  const jobs = new Map([["wtgui-live", sessionJob({ thread: "wtgui-live", cost: 0.5 })]]);
  const spend = [0.1, 0.2, 0.3, 0.4, 0.5].map((usd, i) => ({
    thread: `wtgui-old-${i + 1}`,
    sessionId: `s-${i + 1}`,
    usd,
    estimated: false,
    at: `2026-12-20T1${i}:00:00.000Z`,
  }));
  const markup = full(task({ threads: ["wtgui-live"], sessionSpend: spend }), jobs);
  const rows = spentRows(markup);
  assert.equal(rows.length, 3, "three rows at most, however many sessions the card went through");
  assert.deepEqual(
    rows.map((r) => (textOf(r).match(/\$0\.\d\d/) || [])[0]),
    ["$0.10", "$0.20", "$0.30"],
    "the three are the OLDEST records, oldest first",
  );
  const more = summaryLine(markup);
  assert.ok(more, "the fourth line summarises the rest instead of growing the card");
  assert.match(textOf(more), /\+ 2 more recorded sessions/, "it says how many are not drawn");
  assert.match(textOf(more), /\$0\.90 between them/, "and what the rest are worth, from their own records");
});
