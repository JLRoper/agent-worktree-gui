// The Queue sub-tab's row: one task, its six state words and marks, one sub-row per AGENT and the presses on it.
//
// The row renderer is the page's own code, sliced out of public/queue-cards.js and driven against stubs — the same
// style as assistant-subtabs.test.js. What this pins:
//
//   - the door's six words (queued, running, ready, parked, done, abandoned) reach the marker, the chip and the word,
//     and a word outside them draws an explicit UNKNOWN mark and name rather than falling through to queued;
//   - an abandoned row carries the reason the door required, on the note line, in both card modes;
//   - a done row is the only greyed one;
//   - one sub-row per thread on `threads[]`, each carrying the mark and the card's own pill (class + word) for the
//     status its RUN has in the job map — never the task's stored state, which is why a parked task with a live run
//     still reads RUNNING and a running task whose run is gone reads EXITED;
//   - a legacy record with only `thread` draws one sub-row, and a task nobody has run says so;
//   - every press is a GLYPH whose title= and aria-label= carry the real word (▶ Start, ⤵ Queue, ↺ Requeue, ⏸ Park,
//     ✓ Done, ➡️ Move, ✕ Delete);
//   - Move is a popover: no always-visible <select>, a ➡️ that opens it, and one pick per other assistant carrying
//     data-as-qmove-to — the value the reassign route is posted with.
//   - #410: the agent line's first text is `<project>:<branch>`, no `project <name>` fragment is left in the row,
//     and the blue run chip is the row's last element, right of the session status chip.
//
// The region's top level only constructs a Map and declares functions, so evaluating it executes nothing that needs a
// document. `esc`, the assistant list, the session lookup and the thread-label lookup are handed in.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { queueCardsSource, sliceRegions } from "../tools/panel-testkit.mjs";

const cards = queueCardsSource(); // public/queue-cards.js and its cuts, in page order
const region = sliceRegions(cards, "the queue sub-tab");

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const build = ({ ids = ["assistant-1", "assistant-2"], label = (t) => t } = {}) => {
  const api = new Function(
    "esc",
    "assistantIds",
    "sessionById",
    "assistantThreadName",
    `${region}
return { queueMark, queueStateName, queueStateKey, QUEUE_STATES, queueStateTitle, queueAgentChip, taskCardHtml };`,
  )(esc, () => ids, (id) => ({ id, name: `Assistant ${id}` }), label);
  // THE QUEUE PANE'S OWN CALL, as the pane makes it: a row and the mode, with the assistant and its maps in `kit`.
  // The adapter exists because the renderer gained a mode and a kit object - one function, called twice - and every
  // assertion below is about the FULL card's markup, which this mode still draws byte for byte.
  const queueTaskHtml = (own, row, jobs = new Map(), byId = new Map(), alerts = []) =>
    api.taskCardHtml(row, "full", { own, jobs, byId, alerts });
  return { ...api, queueTaskHtml };
};

const jobs = (pairs) => new Map(pairs);

// THE DOOR'S OWN LIST, read out of the server module rather than copied into this file: the page cannot import it, so
// this read is what keeps the pane's six words and the route's six words ONE vocabulary (queue row 1780).
const doorStates = JSON.parse(
  /export const TASK_STATES = (\[[^\]]*\]);/.exec(readFileSync(new URL("../lib/assistant/queue.js", import.meta.url), "utf8"))[1],
);

test("the pane's six state words are the door's own six", () => {
  const { QUEUE_STATES } = build();
  assert.deepEqual([...QUEUE_STATES], doorStates);
  assert.deepEqual(doorStates, ["queued", "running", "ready", "parked", "done", "abandoned"], "abandoned is a state, not a flag");
});

test("the queue's six markers are the server's six, and a word the pane does not know gets its own mark", () => {
  const { queueMark } = build();
  assert.equal(queueMark("queued"), "○");
  assert.equal(queueMark("running"), "●");
  assert.equal(queueMark("ready"), "◎");
  assert.equal(queueMark("parked"), "⏸");
  assert.equal(queueMark("done"), "✓");
  assert.equal(queueMark("abandoned"), "✕", "abandoned carries the server's own ✕ (lib/assistant/queue-read.js markerOf)");
  // A SEVENTH WORD IS NOT QUEUED. The silent fall-through is the defect row 1780 was filed for, so the unknown mark is a
  // glyph no state draws, and nothing quietly wears the queued ○.
  assert.equal(queueMark("bogus"), "?");
  assert.equal(queueMark(undefined), "?");
  assert.notEqual(queueMark("bogus"), queueMark("queued"), "an unknown word never draws the queued mark");
});

test("queueStateName names each of the six and says UNKNOWN - quoting the word - for anything else", () => {
  const { queueStateName } = build();
  for (const state of ["queued", "running", "ready", "parked", "done", "abandoned"]) {
    assert.equal(queueStateName(state), state);
  }
  assert.equal(queueStateName("bogus"), "unknown (bogus)");
  assert.equal(queueStateName(""), "unknown (no state)");
  assert.equal(queueStateName(undefined), "unknown (no state)");
  assert.notEqual(queueStateName("bogus"), "queued", "an unknown word is never filed as queued");
});

test("each task row renders its state's marker and its marker class", () => {
  const { queueTaskHtml } = build();
  const base = { id: 1, title: "carry it", owner: "assistant-1", files: [] };
  const cases = [
    ["queued", "○"],
    ["running", "●"],
    ["ready", "◎"],
    ["parked", "⏸"],
    ["done", "✓"],
    ["abandoned", "✕"],
  ];
  for (const [state, mark] of cases) {
    const html = queueTaskHtml("assistant-1", { ...base, state }, new Map());
    assert.ok(html.includes(`>${mark}</span>`), `${state} renders its marker ${mark}`);
    assert.ok(html.includes(`as-task-mark is-${state}`), `${state} carries its marker class`);
    assert.equal(html.includes("as-task is-done"), state === "done", `${state} row's greyed class`);
  }
});

test("an abandoned row draws its own word, its own mark and the REASON the door required (queue row 1780)", () => {
  const { queueTaskHtml, taskCardHtml, queueStateTitle } = build();
  const row = {
    id: 42,
    title: "the work nobody will do",
    state: "abandoned",
    files: ["public/board/queue-row.js"],
    abandoned: { reason: "the branch was rebuilt as #43 and this copy is dead", at: "2026-12-31T09:15:00.000Z", by: "reader" },
  };
  const full = queueTaskHtml("assistant-1", row, new Map());
  // THE WORD AND THE MARK, from the row's own state.
  assert.ok(full.includes('<span class="as-task-state is-abandoned"'), "the chip is the abandoned one");
  assert.ok(full.includes(">abandoned</span>"), "and the word a reader sees is abandoned");
  assert.ok(full.includes('class="as-task-mark is-abandoned" aria-hidden="true">✕'), "the marker is the server's ✕");
  assert.ok(full.includes('data-as-qstate="abandoned"'), "the stored state the pane sorts by is unchanged");
  // THE SENTENCE, with the reason ON the line and who recorded it, and the whole of it on hover.
  const said = /<div class="as-task-note is-bad" data-as-qabandoned="reason"[^>]*>([\s\S]*?)<\/div>/.exec(full);
  assert.ok(said, "the note line is drawn");
  assert.match(said[1], /abandoned - the branch was rebuilt as #43 and this copy is dead/, "the reason is on the line, not only in a hover");
  assert.match(said[1], /\(by reader on 2026-12-31\)/, "and who decided it, with the day");
  assert.match(full, /title="ABANDONED - a person dropped this work: nothing landed and nothing will/, "the hover says what the state means");
  assert.ok(!full.includes(">queued</span>"), "nothing on the card calls it queued");
  assert.ok(!full.includes("as-task-nowave"), "a closed row keeps no membership chip, exactly as a done one does not");
  // The chip's own hover quotes the reason too, because the reason IS the record of the decision.
  assert.match(queueStateTitle(row), /abandoned - a person dropped this work[\s\S]*"the branch was rebuilt as #43 and this copy is dead"/);
  // THE COMPACT CARD (the Initiatives tab) draws the same head from the same function: one renderer, two modes.
  const compact = taskCardHtml(row, "compact", { own: "assistant-1" });
  assert.ok(compact.includes("as-task is-compact"), "the compact mode still wears its own class");
  assert.ok(compact.includes('<span class="as-task-state is-abandoned"'), "the compact card says abandoned too");
  assert.ok(compact.includes('class="as-task-mark is-abandoned" aria-hidden="true">✕'), "and carries the same ✕");
  assert.ok(!compact.includes(">queued</span>"), "and never says queued");
  // A ROW THAT CARRIES THE STATE AND NO REASON says so in words: a hand-written file can bypass the door, and silence
  // after the dash would read as "nothing to say" when the reason is the whole record.
  const bare = queueTaskHtml("assistant-1", { id: 44, title: "dropped by hand", state: "abandoned", files: [] }, new Map());
  const bareLine = /data-as-qabandoned="no-reason"[^>]*>([\s\S]*?)<\/div>/.exec(bare);
  assert.ok(bareLine, "the line states that no reason was recorded");
  assert.match(bareLine[1], /abandoned - the row records no reason, which the door requires/);
});

test("an abandoned row keeps its own word over a capped or stale flag left on it (queue row 1780)", () => {
  const { queueTaskHtml } = build();
  const html = queueTaskHtml(
    "assistant-1",
    {
      id: 45,
      title: "dropped after its cap ran out",
      state: "abandoned",
      files: [],
      capped: { why: "its run ended at its tool-call budget" },
      stale: true,
      staleWhy: "its thread has no live run",
      abandoned: { reason: "the tree was released", at: "2026-12-31T10:00:00.000Z", by: "reader" },
    },
    new Map(),
  );
  // The WORD is the person's decision; capped and stale are the history of a run that is not the row's business now.
  assert.ok(html.includes('<span class="as-task-state is-abandoned"'), "abandoned wins the chip");
  assert.ok(!html.includes(">capped</span>"), "a capped flag does not steal the word");
  assert.ok(!html.includes(">stale</span>"), "a stale flag does not steal it either");
  assert.ok(html.includes("data-as-qabandoned"), "and the reason is the sentence the card prints");
  assert.ok(!html.includes("as-task-note is-stale"), "the CAPPED/STALE lines and their repair presses are not drawn");
  assert.ok(!html.includes('data-as-qact="continue"'), "no Continue press on work that was dropped");
});

test("a state word outside the door's six draws UNKNOWN rather than queued, and quotes the word it read", () => {
  const { queueTaskHtml, queueStateTitle } = build();
  const row = { id: 43, title: "a row from a newer panel", state: "paused", files: [] };
  const html = queueTaskHtml("assistant-1", row, new Map());
  assert.ok(html.includes('class="as-task-mark is-unknown" aria-hidden="true">?'), "the mark is the unknown one, not ○");
  assert.ok(!html.includes("as-task-mark is-queued"), "an unknown row never wears the queued mark");
  assert.ok(html.includes('<span class="as-task-state is-unknown"'), "the chip has its own class, never a known state's colour");
  assert.ok(html.includes(">unknown (paused)</span>"), "the word quotes what the file actually holds");
  assert.ok(!html.includes(">queued</span>"), "and nothing calls it queued");
  assert.ok(html.includes('data-as-qstate="paused"'), "the stored word is untouched, so the door can still be told what it was");
  const note = /<div class="as-task-note is-bad" data-as-qunknown="paused"[^>]*>([\s\S]*?)<\/div>/.exec(html);
  assert.ok(note, "the detail pane says the state is unknown");
  assert.match(note[1], /UNKNOWN STATE - this row reads "paused", which this pane does not know/);
  const hover = queueStateTitle(row);
  assert.match(hover, /this row's state reads "paused", which is not one of the queue's six \(queued, running, ready, parked, done, abandoned\)/);
  assert.doesNotMatch(hover, /queued - not started/, "the hover does not explain the queued state this row is not in");
});

test("a stale row and a skipped row carry their reason under the marker", () => {
  const { queueTaskHtml } = build();
  const stale = queueTaskHtml("assistant-1", { id: 2, title: "phantom", state: "running", stale: true, staleWhy: "that thread has no live run", files: [] });
  assert.ok(stale.includes("STALE - that thread has no live run"), "the stale sentence is shown, not a spinner");
  // THE REPAIR IS ON THE ROW (row 570): a STALE label with no door is a dead end, so the card draws the press and says
  // what it does. The server's own description wins when the row carries one.
  assert.match(stale, /data-as-qact="requeue"/, "a stale row offers the repair press");
  assert.match(stale, /data-as-qid="2"/, "and it names the task it repairs");
  assert.match(stale, /data-as-qown="assistant-1"/, "and the queue whose file it writes");
  assert.match(stale, /class="as-qrepair"/, "in the note's own chip");
  assert.match(stale, /clears the dead run and its STALE label, marks this row queued and starts nothing/, "the title says what pressing it does");
  const withServerWords = queueTaskHtml("assistant-1", {
    id: 7,
    title: "phantom with words",
    state: "running",
    stale: true,
    staleWhy: "run run_gone is not in the run store",
    staleRepair: { action: "requeue", label: "Requeue", does: "the route's own sentence about the repair" },
    files: [],
  });
  assert.match(withServerWords, /title="the route's own sentence about the repair"/, "the route's description is the title when present");
  const live = queueTaskHtml("assistant-1", { id: 8, title: "alive", state: "running", files: [] });
  assert.doesNotMatch(live, /data-as-qact="requeue"/, "a live row offers no repair, because nothing is broken");
  const skipped = queueTaskHtml("assistant-1", { id: 3, title: "next", state: "queued", conflict: { files: ["lib/a.js"] }, skipped: "files in use by #2", files: [] });
  assert.ok(skipped.includes("SKIPPED — files in use by #2"), "the conflict's reason is shown on the tab");
});

test("the row offers only transitions away from its current state", () => {
  const { queueTaskHtml } = build();
  const queued = queueTaskHtml("assistant-1", { id: 4, title: "q", state: "queued", files: [] });
  assert.ok(!queued.includes('data-as-qact="queued"'), "no Queue button on a queued row");
  assert.ok(queued.includes('data-as-qact="running"'), "Start is offered");
  assert.ok(queued.includes('data-as-qact="parked"'), "Park is offered");
  assert.ok(queued.includes('data-as-qact="done"'), "Done is offered");
  assert.ok(queued.includes('data-as-qact="delete"'), "delete is always offered");
  const done = queueTaskHtml("assistant-1", { id: 5, title: "d", state: "done", files: [] });
  assert.ok(!done.includes('data-as-qact="done"'), "no Done button on a done row");
  assert.ok(done.includes('data-as-qact="queued"'), "Requeue is offered on a done row");
});

test("every press is a glyph carrying the real word in title= and aria-label=", () => {
  const { queueTaskHtml } = build();
  // A queued row offers the most presses at once: Start, Park, Done, Move and Delete.
  const html = queueTaskHtml("assistant-1", { id: 8, title: "g", state: "queued", files: [], threads: [] });
  const wanted = [
    ["running", "▸", "Start"],
    ["parked", "‖", "Park"],
    ["done", "✓", "Done"],
    ["delete", "✕", "Delete"],
  ];
  for (const [act, glyph, word] of wanted) {
    const m = new RegExp(`<button[^>]*data-as-qact="${act}"[^>]*>`).exec(html);
    assert.ok(m, `${word} is drawn`);
    const tag = m[0];
    assert.ok(html.includes(`>${glyph}</button>`), `${word} is the glyph ${glyph}, not a word`);
    assert.ok(tag.includes(`aria-label="${word}"`), `${word}: aria-label carries the real word`);
    assert.ok(new RegExp(`title="${word} — `).test(tag), `${word}: title starts with the real word`);
  }
  // The Move press is the popover's opener, and the word lives in its own aria-label.
  const mv = /<button[^>]*data-as-qmove-open[^>]*>/.exec(html);
  assert.ok(mv, "Move is offered when another assistant exists");
  assert.ok(mv[0].includes('aria-label="Move"') && mv[0].includes('title="Move — '), "Move: title and aria-label carry the word");
  assert.ok(html.includes(">→</button>"), "Move is the → glyph");
  // A done row's queue press is Requeue, and it says so.
  const done = queueTaskHtml("assistant-1", { id: 9, title: "d", state: "done", files: [] });
  assert.ok(done.includes('aria-label="Requeue"') && done.includes(">↺</button>"), "a done row's ↺ is Requeue");
  // …and a parked row's queue press is the ⤵ Queue one.
  const parked = queueTaskHtml("assistant-1", { id: 10, title: "p", state: "parked", files: [] });
  assert.ok(parked.includes('aria-label="Queue"') && parked.includes(">⇣</button>"), "a parked row's ⇣ is Queue");
});

test("Move is a popover, not an always-visible select", () => {
  const { queueTaskHtml } = build();
  const html = queueTaskHtml("assistant-1", { id: 7, title: "move me", state: "queued", files: [] });
  assert.ok(!html.includes("<select"), "the assistant <select> is gone");
  assert.ok(!html.includes("data-as-qmove=") || html.includes("data-as-qmove-open="), "only the opener carries the old prefix");
  assert.ok(html.includes('class="as-qmove-pop"') && html.includes("hidden"), "the list starts closed");
  assert.ok(html.includes('role="menu"'), "the list is a menu");
  // One pick per OTHER assistant, each carrying the value the reassign route is posted with.
  assert.ok(html.includes('data-as-qmove-to="assistant-2"'), "the other assistant is a pick");
  assert.ok(!html.includes('data-as-qmove-to="assistant-1"'), "the row's own assistant is not a destination");
  assert.ok(html.includes('data-as-qact="reassign"'), "a pick is the same reassign press the button was");
});

test("a row with no other assistant offers no move, and no sentence about the deployment", () => {
  const solo = build({ ids: ["assistant-1"] });
  const html = solo.queueTaskHtml("assistant-1", { id: 6, title: "solo", state: "queued", files: [] });
  assert.ok(!html.includes('data-as-qact="reassign"'), "a lone assistant cannot move work to itself");
  assert.ok(!html.includes("data-as-qmove-open"), "and no ➡️ either");
  // The sentence used to be printed in every row of a one-assistant board, where it read as a disabled control.
  assert.ok(!html.includes("no other assistant to move it to"), "the repeated hint is gone; the control's title says it");
});

test("one sub-row per agent, each with its own mark and the card's own pill", () => {
  const { queueTaskHtml } = build();
  const map = jobs([
    ["T-live", { status: "running" }],
    ["T-loading", { status: "starting" }],
    ["T-done", { status: "done" }],
    ["T-failed", { status: "failed" }],
    ["T-gone", { status: "cancelled" }],
    ["T-asked", { status: "waiting_for_approval" }],
  ]);
  const html = queueTaskHtml(
    "assistant-1",
    { id: 11, title: "carried twice", state: "parked", files: [], threads: ["T-live", "T-done", "T-failed", "T-gone", "T-asked", "T-missing"] },
    map,
  );
  const rows = [...html.matchAll(/<div class="as-task-agent" role="button"[^>]*data-as-qopen="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(rows, ["T-live", "T-done", "T-failed", "T-gone", "T-asked", "T-missing"], "one sub-row per thread, in record order");
  // The mark is the RUN's, so the task being parked does not turn its live agent into a parked one.
  const marks = [...html.matchAll(/<span class="as-agent-mark is-([a-z]+)" aria-hidden="true">(.)<\/span>/g)].map((m) => `${m[1]}:${m[2]}`);
  assert.deepEqual(marks, ["running:●", "done:✓", "queued:○", "queued:○", "parked:⏸", "queued:○"]);
  // …and the pill is the card's own: classes and words, one run at a time. A STOPPED run's chip is a button now (the
  // re-attach press), so the match reads both tags — the word and the classes are unchanged, which is the point.
  const pills = [...html.matchAll(/<(span|button)[^>]*class="([^"]*pill[^"]*)"[^>]*>(running|complete|exited|not-running)/g)].map((m) => `${m[1]}|${m[2]}|${m[3]}`);
  assert.deepEqual(pills, [
    "span|pill pill-running|running",
    "button|pill pill-complete|complete",
    "button|pill pill-notrunning is-failed pill-reattach|exited",
    "button|pill pill-notrunning pill-reattach|not-running",
    "span|pill pill-running|running",
    "button|pill pill-notrunning pill-reattach|not-running",
  ], "the words and classes are the card's own, in record order");
  // COMPLETE is the card's BUTTON (`button.pill-complete`), not a span.
  assert.ok(/<button type="button" class="pill pill-complete"/.test(html), "a done run wears button.pill-complete");
  assert.ok(html.includes(">complete</button>"), "…and the word is the card's");
  // The task-level mark still says what the READER decided.
  assert.ok(html.includes("as-task-mark is-parked"), "the row's own marker is the task state");
});

test("a legacy record with only `thread` draws one sub-row, and a task nobody ran says so", () => {
  const { queueTaskHtml } = build();
  const legacy = queueTaskHtml("assistant-1", { id: 12, title: "old queue", state: "running", thread: "T-legacy", files: [] }, jobs([["T-legacy", { status: "running" }]]));
  assert.equal((legacy.match(/class="as-task-agent"/g) || []).length, 1, "one agent row from the legacy field");
  assert.ok(legacy.includes('data-as-qopen="T-legacy"'), "…opening that thread");
  assert.ok(legacy.includes("pill pill-running"), "…with its live status");
  const empty = queueTaskHtml("assistant-1", { id: 13, title: "not started", state: "queued", files: [], threads: [] }, new Map());
  assert.ok(empty.includes("no agent yet"), "a task with no agent says so instead of drawing a fake one");
  assert.ok(!empty.includes("data-as-qopen"), "…and nothing in it is an opener");
});

test("the current agent's sub-row names the RUN the row is on, beside the thread", () => {
  const { queueTaskHtml } = build();
  // The row's verdict came from its run (queue.js's `runningFlag` sets runBy "run"), and the chip says WHICH record
  // that was: the same slot that used to carry nothing but a thread id.
  const html = queueTaskHtml(
    "assistant-1",
    { id: 20, title: "carry it", state: "running", files: [], threads: ["T-old", "T-live"], runId: "run_live0001", runBy: "run", runStatus: "running", runThread: "T-live" },
    jobs([
      ["T-old", { status: "failed" }],
      ["T-live", { status: "running" }],
    ]),
  );
  assert.ok(html.includes('data-as-qrun="run_live0001"'), "the run id is on the card");
  assert.ok(html.includes(">run_live0001</span>"), "…in the text beside the thread");
  assert.equal((html.match(/class="as-task-agent-run"/g) || []).length, 1, "one run chip: the current agent's, not every thread's");
  // A failed run on the row paints the chip from the ROW's run, not from the newest record on the shared thread.
  const stale = queueTaskHtml(
    "assistant-1",
    { id: 21, title: "the dead attempt", state: "running", files: [], threads: ["T-live"], runId: "run_fail0001", runBy: "run", runStatus: "failed", stale: true, staleWhy: "run run_fail0001 ended failed on thread T-live" },
    jobs([["T-live", { status: "running" }]]),
  );
  assert.ok(stale.includes(">exited<"), "the chip is the row's own failed run, not the retry that shares its thread");
  assert.ok(stale.includes("STALE - run run_fail0001 ended failed"), "and the sentence names the run");
});

test("a two-thread row gives each line its own run and state, and the run id to its own thread", () => {
  const { queueTaskHtml } = build();
  // The row's LIVE run is on T-live; a cancelled duplicate was linked AFTER it, so `threads[]` ends on the dead one.
  // Read by "the newest thread is the row's", the dead line wore the row's running state and the live run's id while
  // the live line carried neither: a cancelled duplicate read as a second RUNNING worker.
  const html = queueTaskHtml(
    "assistant-1",
    {
      id: 40,
      title: "one live, one cancelled duplicate",
      state: "running",
      files: [],
      threads: ["T-live", "T-duplicate"],
      runId: "run_live",
      runThread: "T-live",
      runBy: "run",
      runStatus: "running",
    },
    jobs([
      ["T-live", { id: "run_live", runId: "run_live", status: "running" }],
      ["T-duplicate", { id: "run_cancelled", runId: "run_cancelled", status: "cancelled" }],
    ]),
  );
  const line = (thread) => {
    const at = html.indexOf(`data-as-qopen="${thread}" data-as-qid="40"`);
    const start = html.lastIndexOf('<div class="as-task-agent"', at);
    return html.slice(start, html.indexOf("</div>", at) + 6);
  };
  const live = line("T-live");
  const dead = line("T-duplicate");
  assert.match(live, /class="pill pill-running"[^>]*>running</, "the live thread reads running");
  assert.match(live, /data-as-qrun="run_live"[^>]*>run_live</, "…and carries the live run id");
  assert.match(dead, /class="pill pill-notrunning pill-reattach"[^>]*>not-running</, "the cancelled duplicate reads not-running, not a second RUNNING worker");
  assert.match(dead, /data-as-qrun="run_cancelled"[^>]*>run_cancelled</, "…with its own run id");
  assert.ok(!dead.includes('data-as-qrun="run_live"'), "the live run id is not drawn on the dead thread's line");
  assert.match(html, /class="as-task-state is-running"[^>]*>running</, "the row badge is still driven by the live run");
});

test("the card a person presses names the thread its run is on, and a done row the attempt it finished", () => {
  const { queueTaskHtml } = build();
  // A RUNNING row whose newest link is a cancelled duplicate: the body's press must open the live attempt, not the
  // duplicate. `runThread` is the store's answer, and it wins over "the last thread in the list" (queue row 1189).
  const running = queueTaskHtml(
    "assistant-1",
    { id: 42, title: "open the live one", state: "running", files: [], threads: ["T-live", "T-duplicate"], runId: "run_live", runThread: "T-live", runBy: "run", runStatus: "running" },
    jobs([
      ["T-live", { id: "run_live", runId: "run_live", status: "running" }],
      ["T-duplicate", { id: "run_cancelled", runId: "run_cancelled", status: "cancelled" }],
    ]),
  );
  assert.ok(running.includes('data-as-qthread="T-live"'), "the body opens the thread the row's run is on");
  // A DONE row has no run to read: it keeps the newest attempt, which is the one that finished - and a record whose
  // legacy `thread` is the last entry (the field names the current attempt now) draws the same answer.
  const done = queueTaskHtml(
    "assistant-1",
    { id: 43, title: "finished", state: "done", files: [], thread: "T-second", threads: ["T-dead", "T-second"] },
    jobs([]),
  );
  assert.ok(done.includes('data-as-qthread="T-second"'), "a done row opens the attempt that finished");
  // A record written before `threads` existed still draws its one agent, from the legacy field.
  const legacy = queueTaskHtml("assistant-1", { id: 44, title: "old record", state: "queued", files: [], thread: "T-only" }, jobs([]));
  assert.ok(legacy.includes('data-as-qthread="T-only"'), "a one-thread record still draws from `thread`");
});

test("a payload with no runThread places the row's run by the job that carries its id", () => {
  const { queueTaskHtml } = build();
  // A page served before `runThread` existed: the store's record for the row's run is what says which line it is on.
  const html = queueTaskHtml(
    "assistant-1",
    { id: 41, title: "older payload", state: "running", files: [], threads: ["T-live", "T-duplicate"], runId: "run_live", runBy: "run", runStatus: "running" },
    jobs([
      ["T-live", { id: "run_live", status: "running" }],
      ["T-duplicate", { id: "run_cancelled", status: "cancelled" }],
    ]),
  );
  // The card's BODY is also an opener for the newest thread, so the line is found by the pair the sub-row carries.
  const line = (thread) => {
    const at = html.indexOf(`data-as-qopen="${thread}" data-as-qid="41"`);
    const start = html.lastIndexOf('<div class="as-task-agent"', at);
    return html.slice(start, html.indexOf("</div>", at) + 6);
  };
  assert.match(line("T-live"), /data-as-qrun="run_live"/, "the live run id lands on the live thread");
  assert.ok(!line("T-duplicate").includes('data-as-qrun="run_live"'), "and never on the dead one");
  assert.match(line("T-duplicate"), />not-running</, "the dead thread still reads not-running");
  // A run the store cannot place gets no line at all: a row that names run_trimmed and whose threads name no such job
  // leaves the id off the card rather than painting it on the newest thread.
  const unplaced = queueTaskHtml(
    "assistant-1",
    { id: 42, title: "trimmed run", state: "running", files: [], threads: ["T-live", "T-duplicate"], runId: "run_trimmed", runBy: "run", runStatus: "running", stale: true, staleWhy: "run run_trimmed is not in the run store" },
    jobs([
      ["T-live", { status: "running" }],
      ["T-duplicate", { status: "cancelled" }],
    ]),
  );
  assert.ok(!unplaced.includes('data-as-qrun="run_trimmed"'), "an unplaceable run id is not painted on a guessed line");
  assert.match(unplaced, /class="as-task-state is-stale"/, "…and the row badge still says what the run store answered");
});

test("a pipeline row draws the ROUND's run, not the dead link it names", () => {
  const { queueTaskHtml } = build();
  // The row's `runId` is the stage that ended; the round moved on. The chip beside the thread must name the run the
  // verdict was read from, because a reader who sees the dead id has no way to tell live work from cancelled work.
  const html = queueTaskHtml(
    "assistant-1",
    { id: 30, title: "the round", state: "running", files: [], threads: ["T-old", "T-live"], runId: "run_old", runBy: "round", runStatus: "running", runStage: "review", runThread: "T-live", runJob: "run_new" },
    jobs([
      ["T-old", { status: "done" }],
      ["T-live", { status: "running" }],
    ]),
  );
  assert.ok(html.includes('data-as-qrun="run_new"'), "the chip names the run the round is on");
  assert.ok(!html.includes('data-as-qrun="run_old"'), "the dead link is not passed off as the live one");
  assert.ok(html.includes(">run_new</span>"), "…in the text beside the thread");
  assert.match(html, /title="[^"]*the round's stage review is live on T-live/, "the head says where the verdict came from");
  // A settled round says so in the row's own note, with the stage that ended.
  const settled = queueTaskHtml(
    "assistant-1",
    { id: 31, title: "the round, settled", state: "running", files: [], threads: ["T-old", "T-live"], runId: "run_old", runBy: "round", runStatus: "done", stale: true, staleWhy: "the round is settled: stage review ended done 11:47 on thread T-live" },
    jobs([["T-live", { status: "done" }]]),
  );
  assert.ok(settled.includes("the round is settled: stage review ended done"), "the note names the round's last stage");
});

test("a row with no run id says it is guessing instead of passing a thread match off as evidence", () => {
  const { queueTaskHtml } = build();
  const guessing = queueTaskHtml(
    "assistant-1",
    { id: 22, title: "old row", state: "running", files: [], threads: ["T-old"], runBy: "thread", guessed: true },
    jobs([["T-old", { status: "running" }]]),
  );
  assert.ok(guessing.includes("as-task-agent-run is-guess"), "the guess wears its own class");
  assert.ok(guessing.includes(">guessing</span>"), "…and the word");
  assert.ok(!guessing.includes("data-as-qrun="), "no id is invented for a row that names none");
  assert.match(guessing, /title="[^"]*no run id on this row[^"]*GUESS from its thread/, "the title says where the guess came from");
  // A row judged by the tree fallback says so in its own words.
  const tree = queueTaskHtml(
    "assistant-1",
    { id: 23, title: "old row, tree", state: "running", files: [], threads: ["T-old"], runBy: "tree", guessed: true, worktree: "C:/ProjectDevelopment/Menu/.worktrees/old-40a1b2" },
    new Map(),
  );
  assert.match(tree, /GUESS from a live run in its tree path/, "the tree fallback is named as the guess it is");
  // …and a row the run id judged never wears it.
  const evidence = queueTaskHtml("assistant-1", { id: 24, title: "run row", state: "running", files: [], threads: ["T-live"], runId: "run_x", runBy: "run", runStatus: "running" }, new Map());
  assert.ok(!evidence.includes("is-guess"), "evidence is not labelled a guess");
});

test("the agent's label is drawn when it is not just the thread id", () => {
  const { queueTaskHtml } = build({ label: (t) => (t === "T-named" ? "land the queue row" : t) });
  const named = queueTaskHtml("assistant-1", { id: 14, title: "x", state: "running", files: [], threads: ["T-named", "T-bare"] }, new Map());
  assert.ok(named.includes('<span class="as-task-agent-label">land the queue row</span>'), "a readable label is shown");
  assert.equal((named.match(/class="as-task-agent-label"/g) || []).length, 1, "…and the bare thread id is not printed twice");
});

// A row parked on a QUESTION is not a lane, and the chip is what says so. The join is by thread — the open alert's
// thread against the row's whole `threads[]` history — and it reuses the hold badge's own class, so the stylesheet
// gains nothing for it.
test("a row whose thread is parked on a question wears one `question` chip, and no other row does", () => {
  const { queueTaskHtml } = build();
  const row = { id: 21, title: "carry it", state: "running", files: [], threads: ["T-quiet", "T-asked"] };
  const asked = {
    id: "a1b2c3d4",
    rule: "question",
    status: "open",
    parked: true,
    requestId: "req-7",
    thread: "T-asked",
    at: "2026-11-02T10:00:00.000Z",
    title: "waiting on your answer: which of these?",
    detail: "worker-3 is parked on a question · waiting 4m · 2 choices",
    choices: ["ship it", "wait"],
  };
  const html = queueTaskHtml("assistant-1", row, new Map(), new Map(), [asked]);
  const chips = [...html.matchAll(/<button[^>]*class="as-task-hold as-task-question"[^>]*>question<\/button>/g)];
  assert.equal(chips.length, 1, "exactly one question chip on the row");
  assert.ok(chips[0][0].includes('data-as-qopen="T-asked"'), "the chip opens the ALERT's agent, not the task's last thread");
  assert.ok(chips[0][0].includes('data-as-qquestion="a1b2c3d4"'), "…and names the alert it came from");
  assert.ok(!html.includes("as-qchip"), "no second class was invented for it: the hold badge's own is reused");

  // The control: every way the same alert can fail to be a question in force.
  const control = (alerts, name) =>
    assert.ok(
      !queueTaskHtml("assistant-1", row, new Map(), new Map(), alerts).includes(">question</button>"),
      `${name} draws no chip`,
    );
  control([], "no alerts at all");
  control([{ ...asked, status: "answered" }], "an alert that is closed");
  control([{ ...asked, thread: "T-somebody-else" }], "an alert on another thread");
  control([{ ...asked, parked: false, requestId: null }], "a prose question that is not parked");
  control([{ ...asked, rule: "approval" }], "an approval");
  assert.ok(
    queueTaskHtml("assistant-1", row, new Map(), new Map(), [{ ...asked, rule: "clarify" }]).includes(">question</button>"),
    "a clarify-rule alert is a question even without the parked flag",
  );
  // A legacy record with only `thread` joins the same way, and a row whose thread nobody asked on stays clean.
  assert.ok(
    queueTaskHtml("assistant-1", { id: 22, title: "old", state: "parked", thread: "T-asked", files: [] }, new Map(), new Map(), [asked]).includes(
      'data-as-qopen="T-asked"',
    ),
    "a legacy `thread`-only record joins too",
  );
  assert.ok(
    !queueTaskHtml("assistant-1", { id: 23, title: "quiet", state: "queued", thread: "T-quiet", files: [] }, new Map(), new Map(), [asked]).includes(
      ">question</button>",
    ),
    "the row that was not asked stays clean",
  );
});

// ---- the meta line: the landing and the chips, and NO project word ---------------------------------
// The card's meta line is the tree's landing (`PR #12 open`) plus the budget, the initiative and the pipeline
// (queue rows 978 and 1009). The PROJECT WORD left it in queue row 1016: it was what pushed the three chips onto a
// second meta line at a 480px float, and the project is already named on the card, by the fold's tree sub-row (its
// worktree path) and by an agent line's `project:branch`. The tree, files, attempts and detail are the row's closed
// disclosure. The assertions read those containers rather than the whole markup: a path anywhere else on the row (a
// title, a reason) must not pass for the fact under test.
const metaOf = (html) => {
  const m = /<span class="as-task-meta"[^>]*>([\s\S]*?)<\/span>/.exec(html);
  return m ? m[1] : "";
};
const foldOf = (html) => {
  const m = /<div class="as-task-more-body">([\s\S]*?)<\/div>/.exec(html);
  return m ? m[1] : "";
};

test("the meta line carries no project word, and the files are one press away", () => {
  const { queueTaskHtml } = build();
  const html = queueTaskHtml(
    "assistant-1",
    { id: 1, title: "carry it", state: "queued", project: "Menu", files: ["lib/assistant/queue.js", "public/assistant.js"] },
    new Map(),
  );
  assert.equal(metaOf(html), "", "a row with no PR says nothing on the meta line");
  assert.equal(/\bproject\s/i.test(metaOf(html)), false, "the project word is not on it");
  assert.match(foldOf(html), /files lib\/assistant\/queue\.js, public\/assistant\.js/, "…and the files are in the fold");
  assert.equal(metaOf(html).includes("files"), false, "the files are not printed on the meta line");
});

test("an old row with no project still derives one from its worktree, as the agent line's `<name>:<branch>`", () => {
  const { queueTaskHtml } = build();
  const html = queueTaskHtml(
    "assistant-1",
    { id: 2, title: "old row", state: "running", worktree: "C:/ProjectDevelopment/Menu/.worktrees/put-a-thing-1234", thread: "T-old", files: [] },
    new Map(),
  );
  assert.equal(metaOf(html), "", "the derived name is not printed on the meta line any more");
  assert.match(html, /<code class="as-task-agent-thread"[^>]*>Menu:T-old<\/code>/, "the segment before /.worktrees/, reduced to its directory name, leads the agent line");
  assert.match(foldOf(html), /tree C:\/ProjectDevelopment\/Menu\/\.worktrees\/put-a-thing-1234/, "the tree word keeps the path, in the fold");
});

test("a tree outside .worktrees/ keeps its landing on the meta line, and no project word with it", () => {
  const { queueTaskHtml } = build();
  const html = queueTaskHtml(
    "assistant-1",
    {
      id: 3,
      title: "in the project checkout",
      state: "running",
      worktree: "C:/ProjectDevelopment/Menu",
      row: { path: "C:/ProjectDevelopment/Menu", branch: "main", verdict: "ON MAIN", project: "Menu" },
      files: [],
    },
    new Map(),
  );
  assert.equal(metaOf(html), "PR ON MAIN");
});

test("nothing to say draws NO span, and the files are still on the row", () => {
  const { queueTaskHtml } = build();
  const html = queueTaskHtml("assistant-1", { id: 4, title: "loose work", state: "queued", worktree: "C:/scratch/a-loose-tree", files: ["lib/x.js"] }, new Map());
  assert.equal(metaOf(html), "", "a row that cannot say where it is says nothing");
  assert.match(foldOf(html), /files lib\/x\.js/, "…and the files are in the fold");
});

test("a long project name never touches the meta line, and the fold keeps the first four files", () => {
  const { queueTaskHtml } = build();
  const files = ["lib/a.js", "lib/b.js", "public/c.js", "test/d.test.js", "tools/e.mjs"];
  const html = queueTaskHtml(
    "assistant-1",
    { id: 5, title: "many files", state: "queued", project: "C:/ProjectDevelopment/a-very-long-project-directory-name-that-would-wrap", files },
    new Map(),
  );
  assert.equal(metaOf(html), "", "the name has no line to push around");
  assert.match(foldOf(html), /files lib\/a\.js, lib\/b\.js, public\/c\.js, test\/d\.test\.js…/, "the first four files and the ellipsis");
});

// ---- the head: the state in a word, the TITLE on its first row, and what it is waiting on -------
// ROW 1284 moved the title off its own line and onto the head's first row, immediately after the state chip, where it
// takes the row's spare width (`flex: 1 1 auto; min-width: 0` in public/queue.css) and WRAPS rather than running under
// the five action presses - the presses are the card's own actions column, a sibling of the body that never shrinks.
// So the head is identity, the state and the title; everything the state cannot say (the tree status, the budget, a
// ready wait, a lane, a hold) stays on the meta line under it (queue row 978). This pins the markup; the geometry at
// two widths is measured by tools/verify-queue-title.mjs.
test("the full card's head carries the title on its first row, and the chips a meta line under it", () => {
  const { queueTaskHtml } = build();
  const title = "a title long enough that the second line is doing real work, not decoration";
  const html = queueTaskHtml(
    "assistant-1",
    {
      id: 7,
      title,
      state: "queued",
      project: "Menu",
      budget: 1800,
      files: [],
      row: { pr: { number: 12, state: "open" } },
    },
    new Map(),
  );
  const head = /<div class="as-task-head">([\s\S]*?)<\/div>/.exec(html)[1];
  assert.ok(head.includes("as-task-title"), "the title is on the head line");
  assert.equal(head.includes("as-task-budget"), false, "the budget is not on the head line");
  assert.equal((head.match(/as-task-state\b/g) || []).length, 1, "exactly ONE primary state chip");
  assert.ok(head.includes('<b class="mono">#7</b>'), "the row number stays on the head");
  // The title is the head's LAST item and starts immediately after the state chip, with the whole title in title= and
  // the same text on aria-label= (queue row 1302: the hover and the screen reader both get it whole).
  assert.match(head, /class="as-task-state is-queued"[^>]*>queued<\/span>[\s\S]*<span class="as-task-title" title="a title long enough[^"]*" aria-label="a title long enough[^"]*">a title long enough/, "the title follows the status chip");
  assert.equal((head.match(/as-task-title/g) || []).length, 1, "the head draws the title once");
  // The body's next block is the meta line: the title has no second copy on a line of its own.
  assert.match(html, /<\/div>\s*<div class="as-task-meta-line">/, "the meta line follows the head");
  assert.equal((html.match(/as-task-title/g) || []).length, 1, "one title on the whole card");
  const meta = /<div class="as-task-meta-line">([\s\S]*?)<\/div>/.exec(html);
  assert.ok(meta, "the meta line exists under the title");
  assert.match(meta[1], /class="as-task-meta" data-as-qtree title="PR #12 open">PR #12 open/, "the tree's landing is the labelled fact on it");
  assert.equal(/\bproject\s/i.test(meta[1]), false, "the project word is not on it (queue row 1016)");
  assert.match(meta[1], /data-as-qbudget="1800"[^>]*>budget 1800s/, "the budget is on it");
  assert.ok(meta[1].indexOf("data-as-qtree") < meta[1].indexOf("data-as-qbudget"), "state, then the tree, then the budget");
  // QUEUE ROW 1009: the two chips that used to have a line of their own ride the meta line now, in the order the
  // reader asked for - the budget, then the initiative, then the pipeline - and the disclosure is not on it.
  const order = ["data-as-qbudget", "as-task-inits", "as-task-pipeline"].map((needle) => meta[1].indexOf(needle));
  assert.ok(order.every((at) => at >= 0), `all three sit on the meta line: ${JSON.stringify(order)}`);
  assert.ok(order[0] < order[1] && order[1] < order[2], `the meta row reads budget, initiative, pipeline: ${JSON.stringify(order)}`);
  assert.equal(meta[1].includes("as-task-more"), false, "the disclosure has left the meta line");
  assert.equal(metaOf(html), "PR #12 open", "and the row says where the work LANDS, once, without the project word");
});

test("the head says the state in a word, and a stale row says stale while its data state stays running", () => {
  const { queueTaskHtml } = build();
  const base = { id: 1, title: "carry it", files: [] };
  for (const state of ["queued", "running", "parked", "done"]) {
    const html = queueTaskHtml("assistant-1", { ...base, state }, new Map());
    assert.ok(html.includes(`<span class="as-task-state is-${state}"`), `${state} carries its word`);
    assert.ok(html.includes(`>${state}</span>`), `…and prints it`);
    assert.ok(html.includes(`data-as-qstate="${state}"`), "the data state the drag reads is unchanged");
  }
  const stale = queueTaskHtml("assistant-1", { ...base, id: 2, state: "running", stale: true, staleWhy: "that thread has no live run" }, new Map());
  assert.ok(stale.includes('<span class="as-task-state is-stale"'), "a stale row's word is stale");
  assert.ok(stale.includes(">stale</span>"), "…and it is the word a reader sees");
  assert.ok(stale.includes('data-as-qstate="running"'), "…while the stored state is still running");
  assert.match(stale, /title="stale — the file still says running, but its thread has no live run"/, "the word explains itself on hover");
});

test("a closed notice reads NOTICE, not done, and says what it is instead of 'no agent yet' (row 1387)", () => {
  const { queueTaskHtml } = build();
  const closed = queueTaskHtml("assistant-1", {
    id: 9,
    title: "Collision with other-tree: 1 shared file",
    state: "done",
    notice: true,
    files: ["lib/shared.js"],
    createdBy: "panel",
    doneBy: "assistant-1",
  });
  assert.ok(closed.includes('<span class="as-task-state is-notice"'), "the chip is the notice's own, not the done green");
  assert.ok(closed.includes(">notice</span>"), "and the word says which kind of close it was");
  assert.ok(closed.includes('data-as-qstate="done"'), "the state the pane sorts and filters by is still done");
  assert.ok(closed.includes("a notice the panel filed, not a run"), "the facts line says what the row is");
  assert.ok(!closed.includes("no agent yet"), "so the row does not read as work nobody started");
  assert.match(closed, /^.*title="notice - the panel filed this row for a collision between live trees \(or for the order it settled\) and no agent ever ran it/s, "the word explains itself on hover");
  // A row that is WORK keeps the done word and the green chip: nothing about an ordinary close moves.
  const landed = queueTaskHtml("assistant-1", { id: 10, title: "landed", state: "done", files: [] });
  assert.ok(landed.includes('<span class="as-task-state is-done"'), "landed work keeps its own chip");
  assert.ok(landed.includes(">done</span>"));
  // An OPEN notice keeps the state a reader acts on, and still says what it is on the facts line.
  const open = queueTaskHtml("assistant-1", { id: 11, title: "Collision with other-tree", state: "queued", notice: true, files: [] });
  assert.ok(open.includes(">queued</span>"), "an open notice is still a queued row");
  assert.ok(open.includes("a notice the panel filed, not a run"));
});

test("the row's description, tree, files and attempts sit behind one closed disclosure", () => {
  const { queueTaskHtml } = build();
  const html = queueTaskHtml(
    "assistant-1",
    {
      id: 7,
      title: "fold it",
      state: "queued",
      worktree: "C:/ProjectDevelopment/Menu/.worktrees/fold-1",
      files: ["lib/a.js"],
      attempts: 2,
      detail: "the paragraph a reader only needs after the first question",
      project: "Menu",
    },
    new Map(),
  );
  assert.ok(html.includes('<details class="as-task-more">'), "the disclosure exists");
  assert.ok(!/<details class="as-task-more" open/.test(html), "…and starts closed");
  const fold = foldOf(html);
  assert.match(fold, /tree C:\/ProjectDevelopment\/Menu\/\.worktrees\/fold-1/, "the tree is folded");
  assert.match(fold, /files lib\/a\.js/, "the files are folded");
  assert.match(fold, /2 attempts/, "the attempts are folded");
  assert.match(fold, /the paragraph a reader only needs after the first question/, "the detail is folded");
  assert.ok(!metaOf(html).includes("tree "), "none of it is printed on the facts line");
  assert.match(html, /<summary title="the tree, the files, the attempts and the detail/, "the summary explains the fold on hover");
});

test("the disclosure is the card's LAST row, after the agent line and the filed-by and note lines", () => {
  const { queueTaskHtml } = build();
  const html = queueTaskHtml(
    "assistant-1",
    {
      id: 71,
      title: "fold it last",
      state: "queued",
      worktree: "/repo/.worktrees/fold-last",
      files: ["lib/a.js"],
      detail: "the paragraph behind the last row",
      project: "Menu",
      reason: "the run ended interrupted",
    },
    new Map(),
  );
  const foldAt = html.indexOf('<details class="as-task-more">');
  const factsAt = html.indexOf('class="as-task-facts"');
  assert.ok(foldAt > factsAt && factsAt >= 0, `the fold starts after the facts line: fold ${foldAt}, facts ${factsAt}`);
  // The fold is the body's LAST child: the only thing between its closing tag and the actions column is whitespace.
  assert.match(html, /<\/details>\s*<\/div>\s*<div class="as-task-actions">/, "the disclosure closes the body, immediately before the actions column");
  assert.ok(!/<\/details>[\s\S]*<div class="as-task-(facts|note|filed)/.test(html.slice(foldAt)), "nothing follows the disclosure inside the body");
});

test("the waiting-on chip names the row it waits on and the file the two collide on, in its hover text", () => {
  const { queueTaskHtml } = build();
  const html = queueTaskHtml(
    "assistant-1",
    { id: 8, title: "behind the live peer", state: "queued", files: ["lib/assistant.js", "lib/b.js"], waitingOn: { id: 3, lane: "lib/assistant.js", file: "lib/b.js" } },
    new Map(),
  );
  assert.ok(html.includes('data-as-qwait="3"'), "the chip names the row it waits on");
  assert.ok(html.includes(">waiting on #3</span>"), "…in three words a reader can scan");
  assert.ok(
    /title="waiting on #3 - #3 is live on lib\/b\.js: this row claims the same file/.test(html),
    "…with the file behind the lane's name on hover: a wait is about the file that holds the row, not the lane's own name",
  );

  const quiet = queueTaskHtml("assistant-1", { id: 9, title: "no lane", state: "queued", files: [] }, new Map());
  assert.ok(!quiet.includes("as-task-wait"), "a row with no lane head wears no chip");
});

test("#410: the agent line leads with project:branch and the run chip trails the status chip", () => {
  const { queueTaskHtml } = build();
  const html = queueTaskHtml(
    "assistant-1",
    {
      id: 40,
      title: "the line",
      state: "running",
      project: "agent-worktree-gui",
      files: [],
      threads: ["T-old", "T-live"],
      runId: "run_live0001",
      runThread: "T-live",
      runBy: "run",
      runStatus: "running",
      // The queue's own per-thread decoration: each line knows the project of the tree its own thread ran in.
      agentRows: [
        { project: "agent-worktree-gui", verdict: "MERGED (1 commit)" },
        { project: "agent-worktree-gui", verdict: "UNMERGED (4 commits)" },
      ],
    },
    jobs([
      ["T-old", { status: "failed" }],
      ["T-live", { status: "running" }],
    ]),
  );
  assert.ok(html.includes(">agent-worktree-gui:T-old</code>"), "the earlier agent's first text is project:branch");
  assert.ok(html.includes(">agent-worktree-gui:T-live</code>"), "the live agent's first text is project:branch");
  assert.ok(html.includes(">UNMERGED (4 commits)</span>"), "the landing sentence keeps the verdict");
  assert.ok(!html.includes(">project "), "the late `project <name>` fragment is gone, the word included");
  assert.ok(!/· project /.test(html), "and the sentence does not carry it either");
  // The run chip is the ROW'S LAST ELEMENT: the status pill is immediately before it, so the row reads
  // `... UNMERGED (4 commits) running run_live0001` and nothing can be drawn after the run id.
  const liveRowStart = html.lastIndexOf('<div class="as-task-agent"');
  const liveRow = html.slice(liveRowStart, html.indexOf("</div>", liveRowStart) + 6);
  assert.match(liveRow, /class="pill pill-running"[^>]*>running<\/span>\s*<span class="as-task-agent-run" data-as-qrun="run_live0001"/, "the run chip follows the status chip");
  assert.match(liveRow, /data-as-qrun="run_live0001"[^>]*>run_live0001<\/span>\s*<\/div>$/, "the run chip is the row's last element");
});

test("a tree the disk no longer has is drawn as gone, and a live one is not", () => {
  const { queueTaskHtml } = build();
  // A fixture's own root, with no drive letter: the gone answer is injected here, so the shape being proved is
  // "the path is printed beside the word", not a folder on the machine that wrote the line.
  const row = { id: 77, title: "a row on a deleted tree", state: "done", files: [], worktree: "/gone/tree" };
  const gone = queueTaskHtml("assistant-1", { ...row, worktreeGone: true }, new Map());
  assert.ok(gone.includes("as-gone-chip"), "the gone chip is drawn");
  assert.match(gone, /tree \/gone\/tree <b class="as-gone-chip">gone<\/b>/, "the word follows the path");
  assert.match(gone, /title="this task was bound to \/gone\/tree, and that folder is gone from disk/, "the tooltip keeps the path and says why");
  const live = queueTaskHtml("assistant-1", { ...row, worktreeGone: false }, new Map());
  assert.ok(!live.includes("as-gone-chip"), "a live tree draws no chip");
  assert.ok(live.includes("tree /gone/tree"), "and still names the path");
  const unread = queueTaskHtml("assistant-1", row, new Map());
  assert.ok(!unread.includes("as-gone-chip"), "a row the server did not read draws no claim either way");
});

// A FINISHED ROW SAYS WHICH TREE IT RAN IN, OR THAT IT HAS NONE (queue row 1789). The binding is cleared when the
// directory is removed, so a card that drew nothing could not be told from a row that ran in no tree at all - and the
// second is the keyless cut that jammed the wave ladder: a wave holding such a row cannot pin its lane to what it
// produced. The server derives both facts (lib/assistant/queue-read.js `treeRecorded` / `treeGap`) and the card draws
// what it was handed, so the two states are never one silence.
test("a finished row draws the tree it ran in, or says it has none", () => {
  const { queueTaskHtml } = build();
  const base = { id: 1789, title: "a row that landed", state: "done", files: [] };
  // THE RECORD KEEPS THE TREE: a quiet chip naming which field answered, with the path on the hover.
  const recorded = queueTaskHtml("assistant-1", {
    ...base,
    treeRecorded: { path: "agent-worktree-gui/.worktrees/20261229_0648_ASSISTANT-3_bootLsRemote", from: "trees" },
  });
  assert.match(recorded, /class="as-task-init as-task-treegap is-recorded" data-as-qtreegap="recorded" data-as-qtreefrom="trees"/);
  assert.match(recorded, />tree recorded</);
  assert.match(recorded, /this row's own record still names it \(its trees\)/);
  // NOTHING NAMES A TREE: the loud chip, because this is the defect and not a style.
  const missing = queueTaskHtml("assistant-1", { ...base, treeGap: true });
  assert.match(missing, /class="as-task-init as-task-treegap is-missing" data-as-qtreegap="missing"/);
  assert.match(missing, />ran with no tree</);
  assert.match(missing, /a wave that holds this row cannot pin its lane to what it produced/);
  // An OPEN row draws neither: a row that has not run owes nothing, and its own tree line is where a live binding reads.
  assert.ok(!queueTaskHtml("assistant-1", { ...base, state: "queued", treeGap: true }).includes("as-task-treegap"), "a queued row keeps no tree chip");
  assert.ok(!queueTaskHtml("assistant-1", { ...base, state: "abandoned", treeRecorded: { path: "/w", from: "cut" } }).includes("as-task-treegap"), "nor does a row that was dropped");
  // And a row that binds a tree the disk still has draws no chip either: the tree line already says where it is.
  assert.ok(!queueTaskHtml("assistant-1", { ...base, worktree: "/w/live" }).includes("as-task-treegap"));
});
