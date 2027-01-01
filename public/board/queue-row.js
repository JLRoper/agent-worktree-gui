// queue-row.js - one assistant's task QUEUE as a column of cards: the pane's state, the row and its head, the chips
// that say what a row is waiting on, the agents under a task, and the order the reader put it in. Cut out of
// public/queue-cards.js, which is entry 8 of docs/reports/module-separation-2026-11-28.html's split plan
// (public/board/queue-row.js, from the lines the report measured as 62-529 of a 1,307-line file).
//
// WHY THIS FILE EXISTS. public/queue-cards.js was one 1,254-line closure with 73 internal bindings: the row, the full
// card, the drag, the paint, the two reads and the one write path all shared one scope, so a row that changed a chip
// and a row that changed the drag opened the same file. The report splits it three ways, one file per thing a row
// changes. This is the first cut: the state a queue read fills, the row that draws it, and the order the reader put
// the cards in. Not one body was rewritten and not one call site was touched.
//
// WHAT IS HERE
//
//   the pane's state          the cache of one assistant's queue read, one read in flight per assistant and the
//                             sequence counter that keeps an old answer from painting over a new write, the job map
//                             behind the agent chips, the window of rows drawn, and the one line a refused drop leaves.
//                             (The drag record, the two `let`s the gesture itself assigns, stayed in
//                             public/queue-cards.js: the drag's own cut has not happened yet.)
//   the task index            whose row a `#405` is, and the press that follows one into its row.
//   the row                   the head's own pieces: the state in a word and what it is waiting on, the lane chip,
//                             the hold badge, the question chip and its alert lookup, the project name, and the
//                             agents under the task (queueAgentHtml, its status chip and its re-attach pill), and
//                             the recorded sessions the card went through, drawn under those agents as dim record
//                             rows that are not agents and cannot be pressed (queue row 1333).
//   the order                 QUEUE_BUCKET, queueOrderOf and queueSorted: state bucket first, then the place a card
//                             was dragged to, then the id. queueDropBlocked is the rule a drop is judged by, and
//                             queueCardsIn/queueIdsIn are the pane's own list read back as cards and as ids.
//
// queueProjectName came with this cut although it sat further down the file: the agent row is one of its two callers
// (the full card is the other), and it is the row's own fact - which project a card is about - so it travels with
// the row rather than being handed across the seam four times a paint.
//
// WHAT IT REACHES OUT FOR (by name, at call time, exactly as before the move)
//
//   the panel's own helpers   sessionById, assistantThreadName, isAssistant and hostFor, from public/assistant.js's
//                             IIFE, handed in as this factory's argument.
//   THREE NAMES IT DOES NOT OWN, handed in as `deps.later` because the entry point builds this cut FIRST and the cuts
//                             that own them come after it: renderAssistantQueue and loadQueue (the paint and the
//                             read, in public/board/queue-detail.js) and queueScrollerOf (the pane's own scroller, in
//                             public/board/queue-drag.js). Each is a thunk over the entry point's own record, so the
//                             bodies below keep the spellings they had in the one closure.
//   esc, state                public/app.js's escaping and page state: the pane reads state.assistant, and every row is
//                             built with esc. apiFetch, relTime, restartClassAnimation, flashRowMs and CSS likewise
//                             resolve from the page at call time and are not passed.
//
// THE LOAD CONTRACT. This file declares ONE thing: a factory. public/index.html loads it before public/queue-cards.js,
// and that entry point calls it once and hands the queue's names back under exactly the spellings the call sites
// already use. Nothing here reads an app.js binding while it loads: the factory only builds maps and declares
// functions. The queue sub-tab marker pair below is the test harnesses' slice, kept verbatim from the file
// this cut came out of so the existing slice tests still find the code they drive.


window.WMApp = window.WMApp || {};
window.WMApp.queueRow = function queueRow(deps) {
  "use strict";
  const { sessionById, assistantThreadName, isAssistant, hostFor } = deps;
  const { renderAssistantQueue, loadQueue, queueScrollerOf } = deps.later;

  // ---- the queue sub-tab ------------------------------------------------------------------------
  //
  // One assistant's task queue. It is the one session pane that is a LIST and lives on the session's own row, because
  // the work is that assistant's: what it is carrying, what it has parked and what it has finished. The pane is
  // fetched when the tab opens and after every change — the polled board state carries each assistant's settings but
  // not its queue, and pushing up to 200 tasks × N assistants through the board poll would be a payload nobody reads.
  //
  // The cache is keyed by assistant id so stepping between tabs is instant, and a failed fetch leaves the last good
  // list on screen with the error above it rather than a pane that went blank because one request timed out.
  const queueCache = new Map(); // assistantId -> { view, error, loading, at }
  // One read in flight per assistant, and one counter per assistant. The counter used to be one `let` for the whole
  // page, so two panes' answers judged each other stale; per id, an answer about assistant-2 says nothing about
  // assistant-1. A write bumps its own id's counter too, so a read that was already in flight when the write landed
  // cannot repaint the list the write replaced.
  const queueSeq = new Map(); // assistantId -> number
  const queueInflight = new Map(); // assistantId -> the promise of the read in flight
  // Which row's ➡️ picker is open, keyed `<assistant>:<task>`. One record for the whole float rather than a DOM flag,
  // so the pane can be repainted (the board polls it) without shutting a picker the reader is looking at, and two
  // assistants' task #3 cannot toggle each other's list.
  const qmoveOpen = new Set();
  // The agents' own statuses, from GET /api/jobs, newest turn per thread. It is deliberately NOT the page's own job
  // map: the brief asks the queue to read the run store, so a sub-row cannot inherit a stale status from a card that
  // has not been repainted yet. `at` is the read's clock — a paint re-asks only when the answer is older than a few
  // seconds, which is what keeps the pane's own repaint from becoming a request loop.
  const queueJobs = { at: 0, byThread: new Map(), inflight: null };
  // The card being dragged (null when no gesture is live), the moment the last drag ENDED, and the one line a refused
  // drop says. The ended-at stamp is what tells the click the browser fires at the end of a drag from the reader's own
  // press: a drag must never open a card, and a click must still open its console.
  const queueDropNotes = new Map(); // assistantId -> the sentence a blocked drop left on the pane
  // How much of the FINISHED history the pane draws. A queue holds up to 200 tasks and the pane is rebuilt on every
  // board tick and after every action, so drawing the whole history is a page nobody reads and a DOM the poll keeps
  // paying for. The window lives HERE, outside the painter, keyed by assistant: a repaint reads it back instead of
  // starting at 20 again.
  //
  // IT NEVER APPLIES TO AN OPEN ROW, and that was the defect the reader photographed on 2026-11-28: the window counted
  // from the newest task ID, so a RUNNING row whose id was older than the twenty newest (#402, #404 and #411, three live
  // runs) had no card at all while the caption above it - built from the store's own counts - read "5 running". The tab
  // is the work the assistant is CARRYING, so every queued, running and parked row is drawn; the history is the only
  // thing a window may hide, and the note under the list says how much of it.
  const QUEUE_FIRST = 20;
  const QUEUE_MORE = 50;
  const queueShown = new Map(); // assistantId -> how many of the newest FINISHED tasks the pane draws
  const queueWindowOf = (id) => {
    const n = Number(queueShown.get(String(id)));
    return Number.isFinite(n) && n >= QUEUE_FIRST ? n : QUEUE_FIRST;
  };
  // Ids are handed out in order, so the highest ids ARE the newest tasks. The window is a SET of ids rather than the
  // first N rows: the pane's own bucket/`order` sort still decides where each row is drawn, and loading more adds the
  // next-newest slice without re-ordering the rows already on screen.
  const queueWindowIds = (rows, shown) =>
    new Set(
      (Array.isArray(rows) ? rows : [])
        .slice()
        .sort((a, b) => Number(b.id) - Number(a.id))
        .slice(0, shown)
        .map((t) => String(t.id)),
    );
  // The window's rows in DRAWING order. Every OPEN row first, always, in `queueSorted`'s order (a queued card's drag
  // position is the reader's); then the finished bucket, newest first, down to the window. "Load 50 more" appends older
  // finished rows UNDER the ones on screen instead of inserting them out of sight above.
  const queueWindowRows = (sorted, shown) => {
    const rows = Array.isArray(sorted) ? sorted : [];
    const open = rows.filter((t) => t.state !== "done");
    const finished = rows.filter((t) => t.state === "done");
    const ids = queueWindowIds(finished, shown);
    return [...open, ...finished.filter((t) => ids.has(String(t.id))).sort((a, b) => Number(b.id) - Number(a.id))];
  };
  // The queue file's stamp, off the assistant row the board already carries. It is the server's own mtime+size for
  // state/assistants/<id>/queue.json (lib/assistant/queue.js `readQueueFile`), so it moves on ANY write - this panel's,
  // a script's, another panel's - which is what a clock cannot tell the pane. "" when the payload names none, and that is
  // not "unchanged": the twenty-second clock is then the only guard, exactly as it was before the stamp existed.
  const queueStampOf = (id) => String(sessionById(id)?.queueStamp || "");

  // ---- THE WARM HEAD: the pane's own page of the queue (queue row 1615) ------------------------------
  //
  // THE PANE READS A HEAD, NOT THE STORE. GET /api/assistant/queue?assistantId=x answered 1,066,122 bytes (measured on
  // assistant-3's 200 row queue, 2026-12-30) and the pane re-reads it on every jobs frame and on a 4 s backstop, so the
  // queue it painted was the whole file, re-sent, to draw at most 35 rows. The read now asks for `&head=<n>`: the open
  // rows plus the newest n finished ones, in the drawing fields only, with the server's own counts. The other three
  // readers of this queue (the element, the pipeline window, the waves driver) ask for nothing and are unchanged.
  //
  // WHAT LOADS OLDER ROWS IS A PRESS, NEVER A SCROLL. The pane's existing "Load N more" control raises `queueShown` by
  // QUEUE_MORE (the same press the full view always had), and the head maps that window onto its own page of 30: one
  // press, one read, thirty more finished rows. Nothing here watches a scrollbar, because a queue that appends under a
  // reader who is reading is the defect this pane already paid for once.
  const QUEUE_HEAD_DONE = 30; // the newest finished rows the first paint carries
  const QUEUE_HEAD_PAGE = 30; // and what each press adds
  // A MOVED STAMP IS READ AT MOST THIS OFTEN. The pane re-reads when the file's stamp has moved, and the stamp it compares
  // against is the BOARD's snapshot of it (`assistantList`'s queueStamp) - which is refreshed on the panel's own tick, so
  // after a write from OUTSIDE this page the two stamps disagree until that tick lands. Without a floor the answer's own
  // repaint would start the next read of the same disagreement, and a pane that read on every paint is the request loop
  // this file already carries a comment about. The floor is far under the twenty-second clock the pane used to rely on,
  // and the head read (frames plus the 4 s backstop) is what carries freshness anyway.
  const QUEUE_MOVED_GUARD_MS = 2500;
  // How many presses the pane's own window has taken: initial window QUEUE_FIRST is zero presses, and every press adds
  // QUEUE_MORE. Written as arithmetic on the pane's record rather than a second counter, so a press cannot move one and
  // not the other.
  const queueHeadPresses = (id) => Math.max(0, Math.round((queueWindowOf(id) - QUEUE_FIRST) / QUEUE_MORE));
  const queueDoneWindow = (id) => QUEUE_HEAD_DONE + queueHeadPresses(id) * QUEUE_HEAD_PAGE;
  // A view that carries `head` is a head; one that does not is a full read (a write's own answer still answers with the
  // whole queue, and it is drawn exactly as it always was).
  const queueIsHead = (view) => Number(view?.head) > 0;
  // WHAT THE LAST PAINT DREW, per assistant: the ids it drew and the highest id among them. A row that arrives after
  // this paint is one whose id is ABOVE that high-water mark (ids are handed out in order, which is the same rule the
  // window uses), and it is the one mark the card wears - never a row that merely came into view because the window
  // grew, which is old work arriving, not new work.
  const queueSeen = new Map(); // assistantId -> { ids: Set<string>, maxId: number }
  const queueNewSincePaint = (id, row) => {
    const seen = queueSeen.get(String(id));
    if (!seen) return false; // a cold pane marks nothing: everything on it is "new" and the mark would be noise
    const key = String(row?.id ?? "");
    return Boolean(key) && !seen.ids.has(key) && Number(row?.id) > Number(seen.maxId || 0);
  };
  const queueMarkSeen = (id, rows) => {
    const ids = new Set();
    let maxId = 0;
    for (const t of Array.isArray(rows) ? rows : []) {
      const key = String(t?.id ?? "");
      if (!key) continue;
      ids.add(key);
      maxId = Math.max(maxId, Number(t.id) || 0);
    }
    queueSeen.set(String(id), { ids, maxId });
    // EVERY PAINT REPORTS HERE, AND BEFORE IT WRITES THE PANE. That is what makes this the one place this cut hears
    // a paint, and so the place a miss's sentence is retired by the paint that draws its row (queue row 1700): a
    // sentence deleted in this call is not written into the HTML the paint is about to set, so it leaves the screen
    // WITH the row rather than on the next successful open.
    queueSettleMiss(String(id), Array.isArray(rows) ? rows : []);
  };
  // THE VIEW'S OWN SIGNATURE, for the backstop read: the file's stamp, the counts and every row's id:state. A backstop
  // read that answers the same signature is the same picture, and repainting it would close the disclosure a reader has
  // open and take their text selection with it. A jobs frame is never gated by this - a frame means something moved.
  const queueViewSig = (view) => {
    if (!view) return "";
    const tasks = Array.isArray(view.tasks) ? view.tasks : [];
    return `${view.stamp || ""}|${JSON.stringify(view.counts || {})}|${view.head || 0}|${tasks.map((t) => `${t.id}:${t.state}${t.stale ? "!" : ""}${t.capped ? "^" : ""}`).join(",")}`;
  };

  // ---- a task id is a reference into this pane -------------------------------------------------------
  //
  // The assistant's own prose can say `#405`, and `#405` names one row of ONE assistant's queue. Two questions are
  // answered here, and they are deliberately separate:
  //
  //   WHOSE ROW IS IT (`taskOwnerOf`) is read at RENDER time, when the console turns the words into an anchor
  //   (public/core/console-markdown.js). It answers from every queue this tab holds, and only when exactly ONE
  //   assistant owns the id: each assistant's queue numbers its own tasks, so two queues can both hold a `#405`, and
  //   a guess would send the reader to the wrong list. No owner, or two, is null - the words stay plain.
  //
  //   WHERE IS THE ROW (`queueOpenTask`) is answered at PRESS time, when the reader follows the anchor. A row can be
  //   in the queue and outside the window the pane draws, held by the cache and not yet painted, closed and older
  //   than this pane's page, or in no row of the queue at all - and each of those is a DIFFERENT answer, proved
  //   before it is said (see the block under `ensureTaskIndex`). The press pages to the row in one step when it can,
  //   and one read is made only when this tab has no queue to page. That block is the rule; this line is the map.
  //
  // The attribution is warmed by ONE list read of every queue (`GET /api/assistant/queue` with no id). It is what
  // fills each assistant's cache too, so a press on a fresh page usually has its row already; the read is throttled
  // and single-flight, so a paint that arrives while it is out joins it instead of starting another.
  const TASK_INDEX_TTL = 20000;
  const taskIndex = { at: 0, inflight: null };
  // The attribution, and the signature it was built from. The signature is cheap (one number per cached queue) and
  // changes whenever a cache is replaced, which is every read and every write: no call site has to remember to tell
  // this map that the queues moved.
  let taskOwnersMemo = { sig: "", byId: new Map() };
  const taskIndexSig = () =>
    [...queueCache.keys()]
      .sort()
      .map((k) => `${k}:${queueCache.get(k)?.at || 0}`)
      .join("|");
  function taskOwnersById() {
    const sig = taskIndexSig();
    if (sig === taskOwnersMemo.sig) return taskOwnersMemo.byId;
    const byId = new Map();
    for (const [own, cached] of queueCache) {
      for (const t of Array.isArray(cached?.view?.tasks) ? cached.view.tasks : []) {
        const id = String(t?.id ?? "");
        if (!id) continue;
        const owners = byId.get(id) || new Set();
        owners.add(own);
        byId.set(id, owners);
      }
    }
    taskOwnersMemo = { sig, byId };
    return byId;
  }
  // The assistant that owns a task id, or null when none or more than one does. Never a guess.
  function taskOwnerOf(taskId) {
    const id = String(taskId ?? "").trim();
    if (!id) return null;
    const owners = taskOwnersById().get(id);
    if (!owners || owners.size !== 1) return null;
    const [own] = owners;
    return isAssistant(own) ? own : null;
  }
  // The transcript's own repaint key: a card drawn before this answer landed carries the plain words it could
  // honestly draw then, and the string moving is what tells it to draw them again.
  const taskIndexRev = () => taskIndexSig();
  function ensureTaskIndex() {
    if (taskIndex.inflight) return taskIndex.inflight;
    if (taskIndex.at && Date.now() - taskIndex.at < TASK_INDEX_TTL) return Promise.resolve(false);
    taskIndex.at = Date.now();
    const read = apiFetch("/api/assistant/queue?index=1")
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        let changed = false;
        for (const q of Array.isArray(d.queues) ? d.queues : []) {
          const own = String(q?.assistantId || "");
          // A queue this tab already holds is NOT replaced: the pane's own read is the copy the reader is looking
          // at, and an index answer that left the server a moment earlier must not paint over it.
          if (!own || queueCache.get(own)?.view) continue;
          queueCache.set(own, { view: q, error: null, loading: false, at: Date.now() });
          changed = true;
        }
        if (changed) {
          // The anchors are built while the console renders, so the cards already on screen are asked to draw
          // again. public/assistant.js owns that paint; this is the one thing it is told.
          document.dispatchEvent(new CustomEvent("wtgui:task-index", { detail: { rev: taskIndexRev() } }));
        }
        return changed;
      })
      .catch(() => false)
      .finally(() => {
        taskIndex.inflight = null;
      });
    taskIndex.inflight = read;
    return read;
  }
  // ---- a press that cannot land says WHICH fact is missing (queue row 1700) --------------------------
  //
  // THE DEFECT, measured by the reader: following `#1681` into assistant-3's Queue drew "task #1681 is not in this
  // queue: it has just been read again, and #1681 is not in it." The row was in the queue the whole time - 200 rows
  // in the store, #1681 the 19th of the finished ones, carried by the pane's own head read - and its card appeared in
  // the same pane a moment later. The old body made a claim about the QUEUE out of a miss in the DOM: `reveal()`
  // widened the window from the cache and returned false when it had NOTHING TO DO (the window already covered the
  // row), that false was read as "cannot be revealed", one re-read of the same window followed, and the row's
  // absence from the DOM became "it is not in it". The pane's first fill draws ten cards and appends the rest over
  // the next frames, so a row that is HELD and INSIDE the window is out of the DOM for a beat - a fact about the
  // paint, not about the queue. A note that says otherwise is a screen that lies by a sentence.
  //
  // SO THE PRESS ANSWERS IN THIS ORDER, and each answer is proved before it is said:
  //
  //   drawn           the row is landed on and no sentence is left at all;
  //   held            the cache knows the order, so the id's own place among the finished rows IS the window that
  //                   draws it: widened in ONE step (`queueReveal`) and painted even when the window already covered
  //                   it, because a held row the pane has not drawn yet is a paintable state, not an absence;
  //   closed          the queue's own `row=` read says the row is done and this pane's page stops above it: the
  //                   sentence names its state and its PR rather than pretending the queue does not hold it;
  //   not loaded yet  the queue's read has not landed, or its page does not reach the row: the sentence says so,
  //                   names the control that pages to it, and is retired by the paint that draws the row
  //                   (`queueSettleMiss`) rather than by the next successful open;
  //   not in this     ONLY when the queue's `row=` read refuses the id - the one answer that is a fact about the
  //   queue           queue rather than about this pane;
  //   could not be    a read that did not answer has its own sentence, and never reads as absence.
  //   looked up
  //
  // `queueDropNotes` is the pane's one line and public/board/queue-detail.js draws it as TEXT, so a miss cannot draw a
  // button of its own: the sentences name the control the pane already has ("Load more" under the list, Refresh in
  // the head, which is `data-as-qact="more"` and `"reload"` there). `queueMisses` is what lets a PAINT retire that
  // sentence - the row arriving late is the reader's own case - and `queueLanding` is the press still owed, so a pane
  // that draws the row after the press returned still lands on it.
  const queueMisses = new Map(); // assistantId -> { id, line }
  const queueLanding = new Map(); // assistantId -> the id a press is still looking for
  const queueWatches = new Set(); // `${own}:${id}` - one watcher per pending landing
  let queueMissPaint = ""; // the assistant whose MISS SENTENCE is being painted right now
  // The pane's own "after this frame's paint" (queue-detail.js `afterPaint`, the same rAF-then-timeout order), local
  // because that file's is not this cut's to call. A runtime with no frame clock - a unit test's stub - takes the
  // timeout path, which is the one its own timers can observe.
  const queueAfterPaint = (fn) => {
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(fn, 0));
    else setTimeout(fn, 0);
  };
  const queueRowNodeOf = (own, id) => hostFor(own, "queue")?.querySelector(`.as-task[data-as-qrow="${CSS.escape(id)}"]`) || null;
  const queueTasksOf = (own) => {
    const rows = queueCache.get(String(own))?.view?.tasks;
    return Array.isArray(rows) ? rows : [];
  };
  const queueRowIn = (own, id) => queueTasksOf(own).find((t) => String(t?.id ?? "") === id) || null;
  // THE ROW'S OWN PLACE IN THE WINDOW: the finished rows newest first - the only rows a window can hide, because
  // every queued, running and parked row is drawn always - so one more than its index is the smallest window that
  // draws it. A row that is not done is covered by any window.
  const queuePositionOf = (rows, id) => {
    const done = (Array.isArray(rows) ? rows : [])
      .filter((t) => t && t.state === "done")
      .sort((a, b) => Number(b.id) - Number(a.id));
    const at = done.findIndex((t) => String(t?.id ?? "") === id);
    return at < 0 ? 0 : at + 1;
  };
  // ONE STEP, NOT A GUESS: widen to the row's own place and PAINT. The paint is unconditional - the miss this closes
  // was the pane holding the row and never having drawn that window, and a window that already covers the id is
  // exactly the state that still owes the paint. Answers the drawn node, or null when the paint did not draw it.
  const queueReveal = (own, id) => {
    const at = queuePositionOf(queueTasksOf(own), id);
    if (at > queueWindowOf(own)) queueShown.set(own, at);
    renderAssistantQueue(own);
    return queueRowNodeOf(own, id);
  };
  // THE QUEUE'S OWN ANSWER ABOUT ONE ID, asked of the same read a head row's disclosure uses (`?row=<id>`): it is a
  // fact about the queue's file at this moment, which is the only thing that can make absence a claim about the
  // queue rather than about this pane. A 404 IS the queue saying no; a read that did not answer is a read.
  async function queueReadRow(own, id) {
    try {
      const r = await apiFetch(`/api/assistant/queue?assistantId=${encodeURIComponent(own)}&row=${encodeURIComponent(id)}`);
      if (r.status === 404) return { absent: true };
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return { error: String(d.error || `HTTP ${r.status}`) };
      const tasks = Array.isArray(d?.queue?.tasks) ? d.queue.tasks : [];
      const task = tasks.find((t) => String(t?.id ?? "") === id) || null;
      return task ? { task } : { absent: true };
    } catch (err) {
      return { error: String((err && err.message) || err) };
    }
  }
  // WHAT A MISS SAYS, in the pane's own one line. Each sentence states the fact that was PROVED, and where a control
  // exists it names the control the pane already draws ("Load more" under the list, Refresh in the head) rather than
  // promising a press nothing on the pane answers.
  function queueMissLine(own, id, kind, task, extra = {}) {
    if (kind === "absent") {
      const name = String(sessionById(own)?.name || own);
      return `task #${id} is not in this queue - the store was read for that one row just now and ${name}'s queue holds no id ${id}.`;
    }
    if (kind === "unreadable") {
      return `task #${id} could not be looked up - the queue's own read did not answer (${String(extra.error || "it did not answer")}), so nothing here can say whether it holds that row. Refresh reads the queue again.`;
    }
    if (kind === "closed") {
      const pr = task?.row?.pr && Number(task.row.pr.number) > 0 ? task.row.pr : null;
      const version = String(task?.row?.version || task?.row?.landed?.version || task?.version || "").trim();
      const when = String(task?.doneAt || "").trim().slice(0, 10);
      const prWords = pr ? `PR #${pr.number} is ${String(pr.state || "in an unknown state").toLowerCase()}` : "its row records no PR";
      return `task #${id} is closed - ${queueStateName(task?.state)}${when ? ` since ${when}` : ""}, ${prWords}${version ? `, ${version}` : ""}. The pane's page stops above its card: press Load more under the list to bring it in.`;
    }
    return extra.carried
      ? `task #${id} is not loaded yet - the queue's read carries the row and the pane has not drawn its card. It lands on the row, and this sentence goes, the moment a paint draws it; Refresh reads the queue again now.`
      : `task #${id} is not loaded yet - the queue holds the row and this pane's page stops short of it. Press Load more under the list to page to it, and this sentence goes when its card is drawn.`;
  }
  // THE SENTENCE A MISS LEAVES, set in the pane's one line and remembered BY ID so a paint can retire it. `line` is
  // the exact text this cut wrote, and only that text is ever removed: a blocked drop's line lives in the same map
  // and must not be taken away by a row arriving.
  function queueSayMiss(own, id, kind, task, extra = {}) {
    const line = queueMissLine(own, id, kind, task, extra);
    queueMisses.set(own, { id, line });
    queueDropNotes.set(own, line);
    if (kind === "loading" || kind === "closed") {
      // The row can still arrive - a later fill, a page, a read - and the press that asked for it is still owed.
      queueLanding.set(own, id);
      queueWatchLanding(own);
    }
    // The paint of the sentence itself must not retire it: nothing has arrived, it is being written now.
    queueMissPaint = own;
    try {
      renderAssistantQueue(own);
    } finally {
      queueMissPaint = "";
    }
    return false;
  }
  // THE PAINT THAT DRAWS THE ROW RETIRES THE SENTENCE. queueMarkSeen runs above the innerHTML that writes the pane,
  // so a sentence deleted here is not drawn again: it leaves the screen WITH the row. A landing the press is still
  // owed is (re)armed for one frame later, when the pane holds the node.
  function queueSettleMiss(own, rows) {
    if (queueMissPaint === own) return;
    const miss = queueMisses.get(own);
    const landing = String(queueLanding.get(own) || "");
    const id = miss?.id || landing;
    if (!id) return;
    const shown = queueIsHead(queueCache.get(own)?.view) ? rows.length : queueWindowOf(own);
    if (!queueWindowRows(rows, shown).some((t) => String(t?.id ?? "") === id)) return;
    if (miss && miss.id === id) {
      if (queueDropNotes.get(own) === miss.line) queueDropNotes.delete(own);
      queueMisses.delete(own);
    }
    if (landing) queueWatchLanding(own);
  }
  // A PRESS THE PANE HAS NOT FINISHED DRAWING, looked for after each paint for a few frames. The pane's first fill
  // draws ten cards and appends the rest over the next frames, so the row the reader followed can be written one
  // frame after the press: this reads the DOM and nothing else, and stops the moment it lands - it can never become
  // the read loop this row removed.
  const QUEUE_WATCH_FRAMES = 12;
  function queueWatchLanding(own) {
    const id = String(queueLanding.get(own) || "");
    if (!id) return;
    const key = `${own}:${id}`;
    if (queueWatches.has(key)) return;
    queueWatches.add(key);
    let frames = QUEUE_WATCH_FRAMES;
    const tick = () => {
      if (String(queueLanding.get(own) || "") !== id) {
        queueWatches.delete(key);
        return;
      }
      const row = queueRowNodeOf(own, id);
      if (row) {
        queueWatches.delete(key);
        queueLandOn(own, id, row);
        return;
      }
      if (frames-- > 0) {
        queueAfterPaint(tick);
        return;
      }
      queueWatches.delete(key);
    };
    queueAfterPaint(tick);
  }
  // THE PRESS, FINISHED: the sentence goes, the row is centred in the pane's own scroller and pulsed. A pane still
  // carrying the sentence is painted WITHOUT it first, so what the reader sees is the row and the green pulse rather
  // than a note that says the row is missing.
  function queueLandOn(own, id, row) {
    queueLanding.delete(own);
    queueMisses.delete(own);
    if (queueDropNotes.delete(own)) {
      renderAssistantQueue(own);
      row = queueRowNodeOf(own, id) || row;
    }
    // The scroll is the PANE's, not the page's: the float is a column with its own scroller, and scrollIntoView would
    // move the board under it as well. Centre the row in that scroller.
    const scroller = queueScrollerOf(row);
    if (scroller) {
      const top = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      const want = top - (scroller.clientHeight - row.offsetHeight) / 2;
      scroller.scrollTop = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, want));
    } else {
      row.scrollIntoView({ block: "center", inline: "nearest" });
    }
    // The chart's own green pulse, on this row: the same @keyframes flashrow the table flashes a row with, and the
    // class carries the card's own resting colour so the fade ends where the card started (see public/style.css).
    restartClassAnimation(row, "flash", "flashrow");
    clearTimeout(row._asFlash);
    row._asFlash = setTimeout(() => row.classList.remove("flash"), flashRowMs() + 60);
    return true;
  }

  // Follow a `#405` into its row, and when the press cannot land, say WHICH fact is missing. Four steps, each a fact
  // this pane can prove before it says anything (the block above is the whole rule): drawn, held, the queue's own
  // answer about the id, and - only when a live row is not held yet - ONE read. True when the row was landed on.
  async function queueOpenTask(own, taskId) {
    const id = String(taskId ?? "").trim();
    if (!id || !isAssistant(own)) return false;
    // Widened, painted, landed - or the sentence that says why the paint did not draw it.
    const revealAndLand = (carried) => {
      const node = queueReveal(own, id);
      return node ? queueLandOn(own, id, node) : queueSayMiss(own, id, "loading", null, { carried });
    };

    // 1. DRAWN. Nothing to page and nothing to say.
    let row = queueRowNodeOf(own, id);
    if (row) return queueLandOn(own, id, row);

    // 2. HELD. No read at all: the cache is the order, and the paint is what the press is owed.
    if (queueRowIn(own, id)) return revealAndLand(true);

    // 3. NO VIEW YET: this tab has not read the queue, so ONE read is owed - the pane's own, which a read already in
    //    flight joins rather than repeating. A row it brings is painted and landed on; nothing else is concluded.
    if (!queueCache.get(own)?.view) {
      await loadQueue(own);
      if (queueRowIn(own, id)) return revealAndLand(true);
    }

    // 4. WHAT THE QUEUE SAYS ABOUT THIS ONE ID: a row read, not another window. It is the only answer that can make
    //    absence a fact about the queue, and it carries the state and the PR a closed row is named by.
    const one = await queueReadRow(own, id);
    if (one.absent) return queueSayMiss(own, id, "absent");
    if (one.error) return queueSayMiss(own, id, "unreadable", null, { error: one.error });
    // The read may have answered a row a paint has brought in meanwhile: land on it rather than talking about it.
    if (queueRowIn(own, id)) return revealAndLand(true);
    // 5. CLOSED AND NOT HELD: named, not paged for. A done row is the only kind a window can hide, and paging a
    //    200-row archive under the reader to show one dimmed card is not what a `#id` reference is asking for.
    if (String(one.task?.state || "") === "done") return queueSayMiss(own, id, "closed", one.task);
    // 6. LIVE AND NOT HELD: an open row rides on every page of the queue, so this cache is behind it. ONE read, then
    //    the same one-step reveal.
    await loadQueue(own);
    return revealAndLand(Boolean(queueRowIn(own, id)));
  }

  // ---- THE PANE'S SIX STATE WORDS, AND WHAT A WORD IT DOES NOT KNOW DRAWS (queue row 1780) -----------
  //
  // THE DEFECT THIS BLOCK CLOSES. The store learned `abandoned` (queue row 1779: a CLOSED row a person dropped, with a
  // reason the door refuses by name without one), and the counts, the digest and the open-row nudges were taught it -
  // but not this pane. Both helpers below ended in a fall-through, so an abandoned row drew the `queued` word, the
  // `queued` mark and the queued hover, and public/board/queue-detail.js drew the queued card: dropped work read as
  // work waiting its turn. A word outside the vocabulary did the same thing, which is worse - a status pane that
  // answers a question it cannot answer with the one word that promises a run is a pane that lies by default.
  //
  // SO THE VOCABULARY IS NAMED ONCE, and it is the door's own (`lib/assistant/queue.js` TASK_STATES): queued, running,
  // ready, parked, done, abandoned. The page cannot import that module, so this is the pane's own copy;
  // test/assistant-queue-ui.test.js reads QUEUE_STATES back, so a seventh state added to the door without a word and a
  // mark here is a RED rather than a card that quietly says queued.
  //
  // A WORD OUTSIDE THE SIX DRAWS UNKNOWN: `?` as the mark and `unknown (<the word>)` as the name, quoting the word the
  // file actually holds. Nothing here guesses, and nothing here files an unknown row under a state a reader acts on.
  const QUEUE_STATES = Object.freeze(["queued", "running", "ready", "parked", "done", "abandoned"]);
  // The SERVER's own marks (lib/assistant/queue-read.js `markerOf`, and the legend over TASK_STATES in
  // lib/assistant/queue.js): ○ queued, ● running, ◎ ready, ⏸ parked, ✓ done, ✕ abandoned. Shared rather than invented,
  // so a card and the queue's digest cannot describe one row two ways.
  const QUEUE_STATE_MARKS = Object.freeze({ queued: "○", running: "●", ready: "◎", parked: "⏸", done: "✓", abandoned: "✕" });
  // The unknown mark is NOT a state's glyph: no state draws it, so it cannot be mistaken for one of the six.
  const QUEUE_UNKNOWN_MARK = "?";
  // The state word the row actually holds, trimmed: "" for a row that carries none.
  const queueStateWord = (state) => String(state ?? "").trim();
  // The class-safe key of a state: a known state's own word, else `unknown`. Every `is-` class a card wears comes from
  // this, because `unknown (bogus)` is a NAME, not a token a stylesheet or a selector can hold.
  const queueStateKey = (state) => (QUEUE_STATES.includes(queueStateWord(state)) ? queueStateWord(state) : "unknown");
  const queueMark = (state) => QUEUE_STATE_MARKS[queueStateWord(state)] || QUEUE_UNKNOWN_MARK;
  const queueStateName = (state) => {
    const word = queueStateWord(state);
    return QUEUE_STATES.includes(word) ? word : `unknown (${word || "no state"})`;
  };
  // The word in the head is a STATUS, and hover is where it explains itself: a reader who does not know what "parked"
  // means here gets the rule without a paragraph under every row. The compact card passes `compact`, because the one
  // affordance it does not have is the drag: a tooltip promising one would be a control the card never draws.
  // TWO WORDS ARE ANSWERED BEFORE EVERY DERIVED FLAG (queue row 1780):
  //
  //   abandoned  a person's decision, and it OUTRANKS `capped` and `stale`: those describe a run that is no longer the
  //              row's business, while `abandoned` says there is no landing behind the row and there never will be. The
  //              hover quotes the reason the door required, because that reason IS the record of the decision - a card
  //              that says abandoned and stops is as useless as one that said queued.
  //   unknown    a word outside the door's six says so plainly and names itself, instead of borrowing the queued
  //              sentence: a hover explaining a state the row is not in is the same lie as the word itself.
  const queueStateTitle = (t, compact = false) => {
    const word = queueStateWord(t?.state);
    if (word === "abandoned") {
      const marker = t?.abandoned && typeof t.abandoned === "object" ? t.abandoned : {};
      const reason = String(marker.reason || t?.reason || "").trim();
      const by = String(marker.by || "").trim();
      const at = String(marker.at || "").trim();
      const who = [by ? `by ${by}` : "", at ? `at ${at}` : ""].filter(Boolean).join(" ");
      return `abandoned - a person dropped this work, so nothing landed and nothing will: ${
        reason
          ? `"${reason}"`
          : "the row records no reason, and an abandonment without one is a status word rather than a decision - the door refuses to write one"
      }${who ? ` (recorded ${who})` : ""}. It is closed, counted apart from done and left out of the open-row nudges; Queue puts it back in play`;
    }
    if (!QUEUE_STATES.includes(word)) {
      return `this row's state reads ${word ? `"${word}"` : "nothing"}, which is not one of the queue's six (${QUEUE_STATES.join(
        ", ",
      )}): this pane draws it as UNKNOWN rather than guessing, so nothing here claims the work is waiting, running or closed`;
    }
    return t.capped
      ? `capped - its run ended at its tool-call budget, not because its work was done: ${String(t.capped.why || "its work is in the tree").replace(/^its run/, "that run")}. Continue starts a new session in the same tree`
      : t.stale
      ? `stale — the file still says running, but ${String(t.staleWhy || "its thread has no live run").replace(/^that thread/, "its thread")}`
      : t.state === "running"
        ? t.runBy === "run" && t.runId
          ? `running — run ${t.runId} is ${t.runStatus || "live"}: the row's verdict is read from that run, not from the thread it shares`
          : t.runBy === "round"
            ? `running - the round's ${t.runStage ? `stage ${t.runStage}` : "work"} is live${t.runThread ? ` on ${t.runThread}` : ""}: a pipeline row's verdict is read from its round's stage runs, not from the thread it started on`
            : t.guessed
              ? "running — a run is carrying it, but the row names no run id: this verdict is a guess from its tree path or thread"
              : "running — a run is carrying it; its agent's own status is on the facts line"
        : t.notice
          ? t.state === "done"
            ? "notice - the panel filed this row for a collision between live trees (or for the order it settled) and no agent ever ran it: it is closed as a NOTICE, not as landed work, so the queue's done count does not include it"
            : "notice - the panel filed this row for a collision between live trees (or for the order it settled); no agent is recruited and no tree is cut, so closing it answers the notice rather than landing work"
          : t.state === "parked"
          ? "parked - stopped until the condition in the note is released; nothing starts it by itself"
          : t.state === "ready"
            ? `ready - its branch is pushed and its pull request is open and mergeable, so the wait is the reviewer's${t.ready?.forLabel ? ` (${t.ready.forLabel})` : ""}${Number.isFinite(Number(t.ready?.behind)) ? `, ${t.ready.behind} behind main` : ""}; the row closes when the PR merges past the cut point`
            : t.state === "done"
              ? "done - the record of finished work; it stays in place, dimmed, and can be re-queued"
              : compact
                ? "queued - not started; its queue is where it is started, parked or put in order"
                : "queued - not started; drag the card to change its place, and a card held by another row cannot go above it";
  };
  // What a row is waiting on, on the row's meta line: the LIVE peer it shares a file with. `waitingOn` and `lane` are
  // DERIVED by the store (lib/assistant/queue.js's laneInfo) - this draws the fact the digest already carries, in three
  // words, with the file the pair collide on in title= so the row stays one line.
  function queueLaneChip(t) {
    const w = t?.waitingOn;
    const at = Number(w?.id);
    if (!Number.isFinite(at) || at <= 0) return "";
    const file = String(w?.file || w?.lane || "").trim();
    const title = `waiting on #${at}${file ? ` - #${at} is live on ${file}` : ""}: this row claims the same file, so it waits until #${at} ends and lands`;
    return `<span class="as-task-wait" data-as-qwait="${esc(String(at))}" title="${esc(title)}">waiting on #${esc(String(at))}</span>`;
  }

  // THE ROW'S OWN RUN BUDGET (queue row 915), on the meta line when the row names one: the number the cut sends as
  // the run's budget, and the number the reap judges this run's age by. Drawn only when the row states a number - a
  // chip reading "1800s" on every row that names none would be the panel default repeated as if the row had chosen it.
  function queueBudgetChip(t) {
    const n = Number(t?.budget);
    if (!Number.isFinite(n) || n <= 0) return "";
    const title = `run budget ${n}s - the SPAWN that carries this row sends ${n} seconds as the run's budget, and the reap stops it only when its stream has also been silent past the quiet window`;
    return `<span class="as-task-budget" data-as-qbudget="${esc(String(n))}" title="${esc(title)}">budget ${esc(String(n))}s</span>`;
  }

  // READY'S TWO NUMBERS, on the row's meta line: how long the reviewer has held the work and how far behind main its PR sits.
  // A state word alone cannot tell a row ready for a minute from one ready since Monday, and the whole reason the state
  // exists is that the wait is somebody else's.
  function queueReadyChip(t) {
    if (t?.state !== "ready") return "";
    const r = t.ready && typeof t.ready === "object" ? t.ready : {};
    const waited = String(r.forLabel || "unknown");
    const behind = Number.isFinite(Number(r.behind)) ? `${Number(r.behind)} behind main` : "behind main unknown";
    const title = `ready - the branch is pushed and its pull request is open and mergeable; waiting ${waited}, ${behind}`;
    return `<span class="as-task-ready" data-as-qready="${esc(waited)}" title="${esc(title)}">ready ${esc(waited)} · ${esc(behind)}</span>`;
  }

  // ---- the reader's order, and the hold that can block it ---------------------------------------------------------
  //
  // The pane groups by STATE first - running, queued, ready, parked, done, abandoned - and that grouping is not the drag's to
  // change: a running row is being worked on, a parked one is waiting for somebody, and a done one is the record. Inside a
  // group the rows are sorted by `order` (the place a card was dragged to, written by the reorder action) and then by
  // id, which is the order every queue file written before the drag already drew.
  //
  // ABANDONED IS THE SIXTH BUCKET, and its number is the store's (lib/assistant/queue-hold.js TASK_BUCKET: abandoned 5):
  // dropped work is closed, so it sits with the closed rows rather than among the work in play. A word this map does not
  // name still sorts last (`?? 9`), which is where a row the pane cannot place belongs.
  const QUEUE_BUCKET = { running: 0, queued: 1, ready: 2, parked: 3, done: 4, abandoned: 5 };
  const queueOrderOf = (t) => {
    const n = Number(t?.order);
    return Number.isFinite(n) && n > 0 ? n : Number(t?.id) || 0;
  };
  const queueSorted = (rows) =>
    (Array.isArray(rows) ? rows : [])
      .slice()
      .sort(
        (a, b) =>
          (QUEUE_BUCKET[a.state] ?? 9) - (QUEUE_BUCKET[b.state] ?? 9) ||
          queueOrderOf(a) - queueOrderOf(b) ||
          Number(a.id) - Number(b.id),
      );
  // The row a `task` hold names. Only that kind orders anything on this list: a thread, job, path or manual hold is a
  // park's release condition and names nothing here.
  function queueHoldTarget(t) {
    const hold = t?.hold;
    if (!hold || hold.kind !== "task") return null;
    const m = /^\s*#?\s*(\d+)\s*$/.exec(String(hold.value ?? ""));
    if (!m) return null;
    const ms = Date.parse(String(hold.since || ""));
    return { id: Number(m[1]), since: Number.isFinite(ms) ? new Date(ms).toISOString().slice(11, 16) : null };
  }
  // The badge a card carries when its hold actually blocks a drop. Only those cards wear one: greying out everything
  // above the row a card holds for would also grey the running and done rows the drag is not competing with.
  function queueHoldBadge(t, byId) {
    const target = queueHoldTarget(t);
    if (!target) return "";
    const held = byId && typeof byId.get === "function" ? byId.get(target.id) : null;
    // A hold whose row is gone from this queue, or reads done, has ended — there is nothing left to hold for.
    if (byId && typeof byId.get === "function" && (!held || held.state === "done")) return "";
    const title = `held by #${target.id}${target.since ? ` since ${target.since}` : ""} — this card cannot be dragged above it`;
    return `<span class="as-task-hold" data-as-qhold="${target.id}" title="${esc(title)}">held by #${target.id}</span>`;
  }

  // ---- a row whose agent has stopped to ask something ----------------------------------------------
  //
  // A queue row says what the reader has queued, and a row is a lane only while it is waiting on the QUEUE. A row whose
  // agent is parked on a `clarify` question is waiting on a PERSON instead, and until now it read exactly like a lane:
  // "parked" plus a reason, which is what a board full of held work looks like when it is actually stopped. So the row
  // wears one more word and one press, `question`, over the panel's own alert for that question.
  //
  // The alert is the store's, not a second copy: the assistant's state publishes its OPEN alerts (`rule`, `parked`,
  // `requestId`, `thread`, `title`, `detail`, `choices`) and this only joins one to a row — by THREAD, because a task's
  // agent IS its thread and `threads[]` is the whole history a re-attempt leaves behind. That title is clipped to 70
  // characters server-side, so the chip is a SIGN, never the question: the full text, every choice and the answer are
  // drawn in the agent's own card by the turn renderer (`questionPrompt`/`questionAnswered` in public/app.js), and the
  // press lands there.
  function queueQuestionAlert(t, alerts) {
    const list = Array.isArray(alerts) ? alerts : [];
    if (!list.length) return null;
    const threads = new Set([...(Array.isArray(t?.threads) ? t.threads : []), t?.thread].map((v) => String(v || "")).filter(Boolean));
    if (!threads.size) return null;
    // The panel writes this alert as rule `question` with `parked` and a request id (`lib/assistant.js`'s clarify
    // branch); `clarify` is accepted by name for a record written against the other spelling of the same fact. An
    // APPROVAL is not a question — its box lives on the card too, but it is a different prompt with a different answer
    // route — so it is excluded by rule rather than by whatever shape it happens to carry.
    const isQuestion = (a) =>
      Boolean(a) && a.status === "open" && (a.rule === "question" || a.rule === "clarify") && (a.parked === true || Boolean(a.requestId));
    // The NEWEST when a thread somehow holds two: a re-ask is the question holding the run now.
    return (
      list
        .filter((a) => isQuestion(a) && threads.has(String(a.thread || "")))
        .sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")))[0] || null
    );
  }
  // The chip reuses the hold badge's class on purpose: it is the same kind of thing — a pill-sized condition on a row —
  // and a question is made readable with NO new stylesheet rule. A <button> so Enter and Space are the browser's own,
  // and `data-as-qopen` so it opens its agent through the handler that already opens an agent row (the console turn,
  // not just the card header): one opener, not a second path.
  function queueQuestionChip(t, alerts) {
    const alert = queueQuestionAlert(t, alerts);
    if (!alert) return "";
    const thread = String(alert.thread || "");
    const label = String(assistantThreadName(thread) || "").trim();
    const title = `${label && label !== thread ? `“${label}” ` : ""}(${thread}) has stopped to ask you something — click to open its card; the question, every choice and the answer are in its chat`;
    return `<button type="button" class="as-task-hold as-task-question" data-as-qopen="${esc(thread)}" data-as-qid="${esc(String(t.id))}" data-as-qquestion="${esc(alert.id || "")}" title="${esc(title)}" aria-label="${esc(title)}">question</button>`;
  }
  /**
   * The drop the model refuses, found before the request is sent: a queued row may not sit above a row it holds for
   * while that row is still open. `ids` is the whole visible list as the drop leaves it, so this is the same rule
   * `reorderTasks` applies on the server — the pane just answers without a round trip (and the server still refuses a
   * list that got past a stale pane).
   */
  function queueDropBlocked(tasks, ids) {
    const list = Array.isArray(tasks) ? tasks : [];
    const order = (Array.isArray(ids) ? ids : []).map((v) => Number(v));
    const byId = new Map(list.map((t) => [Number(t.id), t]));
    const pos = new Map(order.map((id, i) => [id, i]));
    for (const id of order) {
      const t = byId.get(id);
      if (!t || t.state !== "queued") continue;
      const target = queueHoldTarget(t);
      if (!target || !pos.has(target.id)) continue;
      const held = byId.get(target.id);
      if (!held || held.state === "done") continue;
      if (pos.get(id) < pos.get(target.id)) {
        return {
          id,
          target: target.id,
          since: target.since,
          line: `#${id} is held by #${target.id}${target.since ? ` since ${target.since}` : ""} — it cannot move above it`,
        };
      }
    }
    return null;
  }
  const queueCardsIn = (el) => {
    const pane = el?.closest?.('[data-subpane="queue"]');
    return pane ? [...pane.querySelectorAll(".as-task")] : [];
  };
  // The ids in the order the pane currently draws them — what a drop sends, and what a drag records before it moves.
  const queueIdsIn = (el) => queueCardsIn(el).map((c) => Number(c.dataset.asQrow)).filter((n) => Number.isFinite(n) && n > 0);

  // ---- one agent per task: the threads that carried it, and the status of the RUN each one is on ------------------
  //
  // The status of an agent is read from GET /api/jobs, by thread — never from the task record. The task's `state` is
  // what the READER decided about the work (queued, running, parked, done); an agent's line is what its RUN is doing,
  // and the two disagree on purpose: a task still marked running whose run went away must read EXITED, and a task the
  // reader parked while its agent keeps working must still read RUNNING. Two sources, two questions, one row.
  //
  // The classes and the words are the card's own (public/app.js's job head, `:4260-4300`), so a queue row and a card
  // cannot describe one run two ways: `.pill.pill-running`, `.pill.pill-notrunning` (+ `.is-failed`), `button.pill-complete`,
  // and the words running / complete / exited / not-running — which `.pill`'s own text-transform paints uppercase.
  const QUEUE_LIVE = new Set(["running", "starting", "waiting", "waiting_for_approval", "queued"]);
  function queueAgentChip(job) {
    const status = String(job?.status || "").toLowerCase();
    if (QUEUE_LIVE.has(status)) {
      // ⏸ is the one live state that is not progress: the run is waiting on the reader (an approval, or an answer).
      const waiting = status === "waiting" || status === "waiting_for_approval";
      return { mark: waiting ? "⏸" : "●", markState: waiting ? "parked" : "running", word: "running", cls: "pill pill-running" };
    }
    if (status === "done") return { mark: "✓", markState: "done", word: "complete", cls: "pill pill-complete", button: true };
    // A stopped agent's chip is the pick-up CONTROL, not a word: `exited` after a failed run and `not-running` for
    // anything else that is not going. Both are the same press the board's own card gives them (`button.pill-continue`
    // on `.pill-notrunning`, `.is-failed` for a failure), because this row is that card's chip in a second place — and
    // the press is where a wedged session is cleared. A LIVE run is deliberately not a control: there is nothing to
    // re-attach, and a press on it could only start a second run over a turn that is already going.
    if (status === "failed") return { mark: "○", markState: "queued", word: "exited", cls: "pill pill-notrunning is-failed", reattach: true };
    // A cancelled/interrupted/stopped run, and a thread the job store has never heard of, say the same thing to a
    // reader — nothing is running it now — and the card says the same word for both of them.
    return { mark: "○", markState: "queued", word: "not-running", cls: "pill pill-notrunning", reattach: true };
  }

  // One sub-row per agent. The whole line is the opener — it carries the mark this RUN owns (not the task's) and the
  // card's own chip — and pressing it opens that agent's card AND the console of the turn it is on (openAgentTurn),
  // not just the card header.
  //
  // The RUN ID rides at the END of the row, after the agent's own status chip: a thread is not one run (two records
  // can share one slug - a failed attempt and its live retry), and the id is the only thing on the card that says
  // which record the row's verdict was read from. It trails the row so the id is read last, after the branch, the
  // title, the landing and the status, and it is never mistaken for the agent's name. A row with no run id says
  // `guessing` in the same slot instead of letting a thread match pass for evidence.
  // WHERE THIS AGENT'S WORK IS. The task's `worktree` is one path that moves with the newest link, so on its own it
  // cannot say where an earlier agent ran. `where` is this thread's own recorded tree (lib/assistant/queue.js
  // `threadTrees`), read back through the board row: the project it belongs to and how that tree LANDS - the verdict
  // for every kind (a research or implementation tree lands by merging locally, a turnover tree also carries a PR).
  // Absent when the queue never wrote a tree for this thread: the line then falls back to the task's own project for
  // the `project:branch` label, and this sentence draws nothing extra, because an absence is not a landing.
  //
  // The PROJECT is not in this sentence any more. It leads the line instead (`agent-worktree-gui:<branch>`, built in
  // queueAgentHtml), where it is read first and cannot be confused with the verdict; the late `project <name>`
  // fragment a reader photographed half way along the row is gone, the word included. The title keeps the tree path,
  // so a reader who wants the project spelled out still finds it one hover away.
  function queueAgentWhere(where) {
    if (!where) return "";
    const parts = [];
    if (where.verdict) parts.push(String(where.verdict));
    if (where.pr?.number) parts.push(`PR #${where.pr.number} ${String(where.pr.state || "").toLowerCase()}`.trim());
    if (!parts.length) return "";
    const text = parts.join(" · ");
    const title = `the tree this agent ran in${where.kindLabel ? ` (${where.kindLabel})` : ""}${where.path ? `: ${where.path}` : ""}. ${where.verdict ? `It lands as ${where.verdict}.` : "Its landing was not read."}${where.pr?.number ? ` Pull request #${where.pr.number} is ${String(where.pr.state || "in an unknown state").toLowerCase()}.` : ""}`;
    return `<span class="as-task-agent-where" title="${esc(title)}">${esc(text)}</span>`;
  }
  // The PROJECT a card is about, in one word — the field the panel wrote when it cut the task, else the project the
  // tree path names (everything before `/.worktrees/`, reduced to its directory name), else the board row's own
  // project. Nothing at all when none of the three says anything: a guessed project reads exactly like a fact, and a
  // wrong one sends the reader to the wrong repository. Always the NAME, never the path — the meta line has room for
  // one short word beside the files, and a path there is what would push them off it.
  function queueProjectName(t) {
    const leaf = (v) =>
      String(v ?? "")
        .trim()
        .replace(/\\/g, "/")
        .replace(/\/+$/, "")
        .split("/")
        .filter(Boolean)
        .pop() || "";
    const own = leaf(t?.project);
    if (own) return own;
    const tree = String(t?.worktree || "").replace(/\\/g, "/");
    const at = tree.toLowerCase().indexOf("/.worktrees/");
    if (at > 0) {
      const before = leaf(tree.slice(0, at));
      if (before) return before;
    }
    return leaf(t?.row?.project);
  }

  // WHICH GATEWAY PROFILE SERVED THIS AGENT'S RUN (queue row 1027), on the agent line it belongs to: the profile is a
  // property of the RUN, not of the row - a thread's newest turn can have run on another profile than the one the
  // assistant is assigned today. Drawn only for a NAMED profile or a refusal, with the same words the turn head uses
  // (public/turns.js `gatewayProfileChipHtml`), so the row and the card cannot describe one run two ways.
  //
  // A REFUSED RUN READS REFUSED BY NAME: the profile it was refused for, the gateway's own code and sentence, and no
  // pretend status - the run never started, and it was never quietly moved to the default base.
  function queueGatewayChip(job) {
    const name = String(job?.gatewayProfile || "").trim();
    // `default` is the resolver's own name for the listener's profile (lib/gateway-profile.js) and what every run
    // records when the reader assigned none. It draws nothing - the chip marks a SECOND profile, never the ordinary one.
    if (!name || name === "default") return "";
    const refused = job?.gatewayRefused && typeof job.gatewayRefused === "object" ? job.gatewayRefused : null;
    if (refused) {
      const code = String(refused.code || "refused");
      const status = Number(refused.status) > 0 ? `HTTP ${Number(refused.status)} · ` : "";
      const why = String(refused.message || "").trim();
      const title = `gateway profile "${name}" was refused (${status}${code}${why ? `: ${why}` : ""}) - this run was not started, and it was NOT sent to the default profile`;
      return `<span class="as-task-profile is-refused" data-as-qprofile="${esc(name)}" data-as-qrefused="${esc(code)}" title="${esc(title)}">refused ${esc(name)}</span>`;
    }
    const base = String(job?.gatewayBase || "").trim();
    // PARKED ON AN UNSERVED PROFILE (queue row 1030): the same word the card head uses, from the same hold, so the row
    // and the card cannot describe one run two ways.
    const hold = job?.profileHold && typeof job.profileHold === "object" ? job.profileHold : null;
    if (hold && String(hold.value || "").trim() === name) {
      const at = String(hold.base || base || "").trim();
      const title = `the gateway no longer serves profile "${name}" (${String(hold.code || "profile_unknown")}) - this agent's run is PARKED at ${at || "its own base"}, not ended, and it resumes on its own when the profile is served again`;
      return `<span class="as-task-profile is-held" data-as-qprofile="${esc(name)}" data-as-qheld="1"${at ? ` data-as-qprofile-base="${esc(at)}"` : ""} title="${esc(title)}">parked ${esc(name)}</span>`;
    }
    const title = `this agent's run is served by the Hermes gateway profile "${name}"${base ? ` at ${base}` : ""} - read from /api/jobs, not from the task record`;
    return `<span class="as-task-profile" data-as-qprofile="${esc(name)}"${base ? ` data-as-qprofile-base="${esc(base)}"` : ""} title="${esc(title)}">profile ${esc(name)}</span>`;
  }

  // ---- what a session cost and took (queue row 1285) ----------------------------------------------
  //
  // THE FIGURE IS THE RECORD'S OWN, and there is no price table beside it to disagree with it:
  // `stats.cost_usd` is the gateway's own recorded estimate for the session (`cost_basis` "record",
  // `cost_note` "the gateway's own recorded estimate (provider_models_api)"), so this file multiplies nothing and
  // holds no rate. `cost_estimated` is true on every record the gateway writes, and the reader's answer keeps the
  // mark: an estimate is drawn `~$0.42`, and the word "gateway estimate" is in the hover, because the marker
  // alone is a glyph a reader has to already know.
  //
  // THE TIME IS THE RECORD'S OWN TOO. `durationMs` is a turn's start to end, and a LIVE turn has none yet, so a
  // live row reads the same record's clock (`startedAt` to now) rather than showing no time at all: a figure that
  // appeared only once the turn ended would be missing from every row the reader is watching right now.
  //
  // COARSE ON PURPOSE: a session row is one line in a column of cards, and "12m" is what a reader is looking for.
  // The precise `12m04s` is the console's own readout (public/core/dom-format.js `fmtDur`), and the two are
  // different surfaces rather than two answers to one question.
  function queueSessionTook(ms) {
    const s = Math.max(0, Math.round(Number(ms) / 1000));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m`;
    if (s < 86400) return `${Math.floor(s / 3600)}h`;
    return `${Math.floor(s / 86400)}d`;
  }

  // The token count the hover answers with. `tokens.total` is the gateway's own count for the turn; a live turn
  // has not been given one yet and its running counters are on `stats`, so the two are read in that order rather
  // than a live row saying nothing. Exact, with its thousands separated: a hover has the room, where the readout's
  // compact `383.86K` (public/app.js `fmtTokens`) is for a row with 40 px to spare.
  function queueSessionTokens(job) {
    const total = Number(job && job.tokens && job.tokens.total);
    if (Number.isFinite(total) && total > 0) return total;
    const stats = job && job.stats && typeof job.stats === "object" ? job.stats : null;
    const counted = (Number(stats && stats.input_tokens) || 0) + (Number(stats && stats.output_tokens) || 0);
    return counted > 0 ? counted : null;
  }

  // The session's own figures as ONE compact element: `~$0.42 · 12m`, with the tokens and the word "estimate" in
  // its title rather than on the row. Nothing to say (no priced record and no clock) draws nothing at all.
  function queueSessionCostHtml(job) {
    if (!job) return "";
    const stats = job.stats && typeof job.stats === "object" ? job.stats : null;
    const cost = stats && Number.isFinite(stats.cost_usd) ? stats.cost_usd : null;
    const started = Date.parse(String(job.startedAt || ""));
    const ended = Date.parse(String(job.endedAt || ""));
    const settled = Number.isFinite(job.durationMs);
    const took = settled
      ? Number(job.durationMs)
      : !Number.isFinite(ended) && Number.isFinite(started)
        ? Math.max(0, Date.now() - started)
        : null;
    if (cost === null && took === null) return "";
    const estimated = Boolean(stats && stats.cost_estimated);
    const money = cost === null ? "" : `${estimated ? "~" : ""}${fmtUsd(cost)}`;
    const tokens = queueSessionTokens(job);
    const text = [money, took === null ? "" : queueSessionTook(took)].filter(Boolean).join(" \u00b7 ");
    const why = [
      money
        ? `${money} is what this session has cost${estimated ? ", a gateway estimate" : ""}${
            stats && stats.cost_note ? `, ${stats.cost_note}` : ""
          }`
        : "",
      tokens ? `${String(tokens).replace(/\B(?=(\d{3})+(?!\d))/g, ",")} tokens on its last turn` : "",
      took === null
        ? ""
        : settled
          ? `${queueSessionTook(took)} is how long its last turn took`
          : `${queueSessionTook(took)} so far - its turn is still running`,
    ]
      .filter(Boolean)
      .join(" \u00b7 ");
    return `<span class="as-task-agent-cost" data-as-qcost="${estimated ? "estimate" : "billed"}" title="${esc(why)}">${esc(text)}</span>`;
  }

  // ---- the task's own tally (queue row 1285; the meta line's first chip since row 1301) --------------
  //
  // THE SUM OF THE SESSIONS THE TASK CARRIES, each read from its own record, never priced here. One thread is one
  // session, so a `threads` list that names one twice is counted once, and a session the job store holds no
  // record for contributes nothing: nothing is not the same as zero, and this figure is not a guess.
  //
  // "SO FAR" IS THE OPEN STATE'S WORD. A task that is not done is still spending, so its total is drawn as the
  // running sum it is; the marker goes when the row is marked done, and the total freezes. That is also why a task
  // with nothing priced draws NOTHING rather than $0.00 - no session of it has a record yet, and a zero would
  // claim it cost nothing.
  //
  // THE PRICE LIMIT AND THE COLOUR (queue row 1301, made a SETTING by row 1322). The reader's ask is that the total is
  // the FIRST chip on the meta line and that its COLOUR carries the warning, so a card's cost is read at a glance
  // without opening anything: green below half the limit, amber from half up to the limit, red at or over it.
  //
  // THE LIMIT IS READ, NOT COPIED (row 1322). It is the panel setting `state.settings.taskPriceLimitUsd`, published by
  // server.js settingsOut and saved by POST /api/settings/task-price-limit, and it is read HERE, where the chip's band
  // is decided - never kept as a second copy of the number in this file. Ten dollars is the panel's default
  // (TASK_PRICE_LIMIT_USD_DEFAULT, server.js), which is what this card coloured against before the setting existed, so
  // the colours do not move until someone sets it.
  //
  // ZERO OR EMPTY IS NO LIMIT, and that is a STATE rather than a missing value: the total is still drawn, in the
  // NEUTRAL colour, and its hover says plainly that nothing is limited - never the red of a breach and never the green
  // of a safe one. A card with nothing priced still draws no chip at all, limit or no limit.
  //
  // The figure and the colour are computed from the same sum, so they cannot disagree, and the hover says which band
  // the total is in. The fallback below is reached only by a page that has not received the settings payload yet (the
  // key absent); it is the panel's own default restated for that window, and the gate proves the painted colour
  // follows the SAVED number rather than it.
  const TASK_PRICE_LIMIT_USD_FALLBACK = 10;
  function taskPriceLimitUsd() {
    const raw = state && state.settings ? state.settings.taskPriceLimitUsd : undefined;
    if (raw === undefined) return TASK_PRICE_LIMIT_USD_FALLBACK;
    if (raw === null || raw === "") return 0;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return TASK_PRICE_LIMIT_USD_FALLBACK;
    return n;
  }
  // THE SESSIONS THIS CARD HAS ALREADY BEEN CHARGED FOR (queue row 1331), served on the row by the queue read
  // (lib/assistant/queue-ops.js) out of state/session-spend.json, where lib/jobs.js writes one entry per settled
  // session. KEYED BY SESSION, NOT BY THREAD: one thread hosts several sessions over its life, so a per-thread
  // figure is wrong in one direction or the other - added back while the session row still exists it double counts,
  // and taken as a max it loses the older session when the thread is reused. The entry's own `at` is kept as well as
  // deduped on, because the record rows below say how long ago it was written (queue row 1333).
  function queueRecordedSessions(t) {
    const recorded = new Map();
    for (const rec of Array.isArray(t?.sessionSpend) ? t.sessionSpend : []) {
      const sessionId = String(rec?.sessionId || "").trim();
      const usd = Number(rec?.usd);
      if (!sessionId || !Number.isFinite(usd)) continue;
      const at = String(rec?.at || "");
      const had = recorded.get(sessionId);
      if (had && (Date.parse(String(had.at || "")) || 0) > (Date.parse(at) || 0)) continue;
      recorded.set(sessionId, { sessionId, thread: String(rec?.thread || ""), usd, estimated: rec?.estimated === true, at });
    }
    return recorded;
  }
  // THE SESSION EACH OF THOSE THREADS IS ON NOW, by thread. That is the one figure the card counts LIVE, and it is the
  // one a record must never be added on top of: the cost is read by session whether or not the card lists it, so adding
  // both would count the same session twice. ONE function, read by the chip's total AND by the record rows below, so
  // the two can never disagree about which sessions are current - a disagreement either counts a session twice or
  // loses it from both.
  function queueCurrentSessions(threads, jobs) {
    const jobOn = (th) => (jobs && typeof jobs.get === "function" ? jobs.get(th) || null : null);
    const current = new Set();
    for (const th of Array.isArray(threads) ? threads : []) {
      const key = String(th || "");
      if (!key) continue;
      current.add(String(jobOn(key)?.sessionId || key));
    }
    return current;
  }
  function queueTaskTally(t, id, jobs, threads) {
    const jobOn = (th) => (jobs && typeof jobs.get === "function" ? jobs.get(th) || null : null);
    const recorded = queueRecordedSessions(t);
    const seen = new Set();
    const list = [];
    for (const th of Array.isArray(threads) ? threads : []) {
      const key = String(th || "");
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push(key);
    }
    const current = queueCurrentSessions(list, jobs);
    let usd = 0;
    let priced = 0;
    let estimated = false;
    let goneUsd = 0;
    let gonePriced = 0;
    let goneEstimated = false;
    // EACH THREAD'S CURRENT SESSION, COUNTED ONCE: the live figure from the job record, and that session's own
    // recorded figure only when the live read has nothing to say - a pruned session row leaves the job with no priced
    // stats, and the record is all that is left of it.
    for (const key of list) {
      const job = jobOn(key);
      const stats = job && job.stats;
      if (stats && Number.isFinite(stats.cost_usd)) {
        priced += 1;
        usd += stats.cost_usd;
        if (stats.cost_estimated) estimated = true;
        continue;
      }
      const rec = recorded.get(String(job?.sessionId || key));
      if (!rec) continue;
      priced += 1;
      usd += rec.usd;
      if (rec.estimated) estimated = true;
    }
    // ...AND EVERY RECORDED SESSION THAT IS NOT A CURRENT ONE: a thread detached from the card, or a session a reused
    // thread has moved past. This is the half that outlives the sessions, and counting it by session id is what keeps
    // a reattach from adding the same figure a second time.
    for (const [sessionId, rec] of recorded) {
      if (current.has(sessionId)) continue;
      priced += 1;
      usd += rec.usd;
      goneUsd += rec.usd;
      gonePriced += 1;
      if (rec.estimated) {
        estimated = true;
        goneEstimated = true;
      }
    }
    if (!priced) return "";
    const money = `${estimated ? "~" : ""}${fmtUsd(usd)}`;
    const done = String(t && t.state) === "done";
    // HOW MUCH OF THE TOTAL NO LONGER HAS A SESSION ON THE CARD (queue row 1331): the reader must be able to tell a
    // figure still being added to from one that is entirely a record of work that has been cleaned up.
    const goneWord = gonePriced
      ? `${goneEstimated ? "~" : ""}${fmtUsd(goneUsd)} of it is recorded on ${gonePriced} session${gonePriced === 1 ? "" : "s"} no longer attached to the card`
      : "";
    // THE BAND THE TOTAL IS IN, from the sum the chip prints and the limit the panel holds. `at` the limit is RED, never
    // amber: the limit is the number the colour is a warning about, so reaching it is already the warning. A limit of
    // zero is NO limit, so the total is NEUTRAL: nothing is being measured against it, and drawing it green would claim
    // a safety nobody set.
    const limit = taskPriceLimitUsd();
    const band = limit > 0 ? (usd >= limit ? "over" : usd >= limit / 2 ? "close" : "under") : "unlimited";
    const bandWord =
      band === "unlimited"
        ? "no price limit is set, so this total is drawn neutral: nothing is limited and nothing is marked"
        : band === "over"
          ? `at or over the card's ${fmtUsd(limit)} price limit`
          : band === "close"
            ? `over half of the card's ${fmtUsd(limit)} price limit`
            : `under half of the card's ${fmtUsd(limit)} price limit`;
    const why =
      `${priced} session${priced === 1 ? "" : "s"} on this task, summed from their own records: ${money}` +
      (estimated ? ", a gateway estimate, the gateway's own recorded estimate (provider_models_api)" : "") +
      (done ? " - the task is done, so this is the final total" : " so far - the task is not done, and the total grows with every run") +
      (goneWord ? `; ${goneWord}` : "") +
      (band === "unlimited" ? `; ${bandWord} (the limit is a setting: Settings, Cards)` : `; it is ${bandWord}, which is what its colour says`);
    return `<span class="as-task-tally is-${band}" data-as-qtally="${esc(money)}" data-as-qtally-sessions="${priced}" data-as-qtally-state="${band}"${
      done ? " data-as-qtally-fixed" : ""
    } title="${esc(why)}">${esc(done ? money : `${money} so far`)}</span>`;
  }

  // ---- the sessions a card went through, drawn as records (queue row 1333) ------------------------
  //
  // A CARD'S TOTAL IS NOT THE ONLY THING ITS SESSIONS SAY. queueTaskTally above counts every recorded session that is
  // not a current one, and its hover says how much of the total those sessions hold; the reader asked to SEE them,
  // because the chip says what a card cost while these rows say how many sessions it went through, which is how a card
  // that has been re-run again and again is spotted.
  //
  // ONE SET, TWO DRAWINGS. The set is built by the SAME two helpers the total uses (queueRecordedSessions and
  // queueCurrentSessions), so the rows and the chip cannot disagree about which sessions are gone: a session drawn
  // here is counted there, and a session already drawn as a live or finished agent row is not drawn here.
  //
  // A RECORD IS NOT AN AGENT. The row carries no role, no tab stop, no data-as-qopen/qact (so nothing on it can steer,
  // stop or re-run anything), no agent mark, no pill and no live wording: it says what the session cost, the thread it
  // belonged to, and how long ago its `at` stamp was written. It wears `as-task-spent` and the existing `is-none`
  // (which already means "this line is not a control": no pointer, no hover wash), and it dims itself with an inline
  // opacity, because this change claims one file and must not ask public/queue.css for a rule it cannot add.
  //
  // THREE ROWS, THEN A LINE. A card re-run thirty times must not become a thirty-line card: the three OLDEST records
  // are drawn (oldest first, so the history reads down the card) and a fourth line says how many are left and what
  // they are worth between them.
  const QUEUE_SPENT_ROWS = 3;
  /**
   * The card's recorded sessions that are NOT any thread's current session, oldest first. A stamp nobody can read
   * sorts last (it cannot be placed in time), and the session id breaks a tie, so two paints of one card draw the
   * same three rows in the same order.
   */
  function queueSpentSessions(t, threads, jobs) {
    const current = queueCurrentSessions(threads, jobs);
    const list = [];
    for (const [sessionId, rec] of queueRecordedSessions(t)) {
      if (current.has(sessionId)) continue;
      list.push(rec);
    }
    const when = (rec) => {
      const ms = Date.parse(String(rec?.at || ""));
      return Number.isFinite(ms) ? ms : Infinity;
    };
    return list.sort((a, b) => when(a) - when(b) || String(a.sessionId).localeCompare(String(b.sessionId)));
  }
  // Coarse, like the agent row's own `12m`: a record's age is read at a glance and the exact stamp is the hover. A
  // stamp nobody can read says so in words - the page's relTime answers a long dash for one, and a dash in this slot
  // would read as a figure that failed to load.
  function queueSpentAgo(at) {
    const ms = Date.parse(String(at || ""));
    if (!Number.isFinite(ms)) return "age unknown";
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return `${s}s ago`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h}h ago`;
    return `${Math.round(h / 24)}d ago`;
  }
  // ONE RECORD, one row. The thread leads (it is what an agent row leads with too, so the records read as a column
  // under the agents), then the figure, then the age, then the transcript slot. The record store keeps no transcript
  // reference today, so that slot says `no transcript` in words; a payload that ever carries an http(s)
  // `transcriptUrl` draws the anchor instead, and only then - never a link to nothing.
  function queueSpentRowHtml(rec) {
    const thread = String(rec?.thread || "").trim();
    const label = thread ? String(assistantThreadName(thread) || "").trim() : "";
    const named = Boolean(label) && label !== thread;
    const money = `${rec?.estimated ? "~" : ""}${fmtUsd(rec.usd)}`;
    const stamp = String(rec?.at || "").trim();
    const ago = queueSpentAgo(stamp);
    const link = String(rec?.transcriptUrl || "").trim();
    const href = /^https?:\/\//i.test(link) ? link : "";
    const why =
      `a RECORDED session, not an agent: ${rec.sessionId} ran on ${thread || "no recorded thread"}, and its last turn was written here at ${
        stamp || "no recorded stamp"
      } (${ago}). It cost ${money}${rec.estimated ? ", a gateway estimate" : ""}, and it is counted in this card's total. ` +
      "It has ended, so nothing here can be pressed to steer, stop or re-run it.";
    return `<div class="as-task-agent as-task-spent is-none" data-as-qspent="${esc(String(rec.sessionId))}" style="opacity:.58" title="${esc(why)}">
            <span class="as-task-spent-word" aria-hidden="true">recorded</span>
            <code class="as-task-agent-thread" title="${esc(thread ? `the thread this session ran on: ${thread}` : "the record names no thread")}">${esc(thread || "thread not recorded")}</code>
            ${named ? `<span class="as-task-agent-label">${esc(label)}</span>` : ""}
            <span class="as-task-spent-usd" title="${esc(`${money} is what this session's recorded turn cost${rec.estimated ? ", a gateway estimate" : ""}`)}">${esc(money)}</span>
            <span class="as-task-spent-at" title="${esc(stamp ? `last recorded at ${stamp}` : "the record carries no stamp")}">${esc(ago)}</span>
            ${href ? `<a class="as-task-spent-link" href="${esc(href)}" target="_blank" rel="noreferrer">transcript</a>` : `<span class="as-task-spent-none">no transcript</span>`}
          </div>`;
  }
  // THE RECORD ROWS OF ONE CARD, drawn under its agent rows: the three oldest, then the summary line for the rest.
  function queueSpentRowsHtml(t, threads, jobs) {
    const rows = queueSpentSessions(t, threads, jobs);
    if (!rows.length) return "";
    const drawn = rows.slice(0, QUEUE_SPENT_ROWS);
    const rest = rows.slice(QUEUE_SPENT_ROWS);
    const restMoney = `${rest.some((r) => r.estimated) ? "~" : ""}${fmtUsd(rest.reduce((n, r) => n + r.usd, 0))}`;
    const more = rest.length
      ? `<div class="as-task-spent-more is-none" style="opacity:.58" title="${esc(
          `this card draws the three oldest of its recorded sessions above and summarises the rest here, so a card re-run thirty times is still four lines. The ${rest.length} not drawn ${rest.length === 1 ? "is" : "are"} counted in this card's total.`,
        )}">+ ${rest.length} more recorded session${rest.length === 1 ? "" : "s"}, ${esc(restMoney)} between them</div>`
      : "";
    return drawn.map(queueSpentRowHtml).join("") + more;
  }

  function queueAgentHtml(id, t, thread, jobs, where = null) {
    const threads = Array.isArray(t?.threads) && t.threads.length ? t.threads.filter(Boolean) : t?.thread ? [t.thread] : [];
    const current = threads.length ? threads[threads.length - 1] : "";
    // WHICH LINE THE ROW'S RUN IS ON. `threads[]` is every agent that has carried the task, first first, and its LAST
    // entry is only the newest LINK - not necessarily the thread the run the row names is on: a cancelled duplicate
    // linked after a live run makes the newest thread a dead one. `runThread` is the store's own answer (the thread of
    // the run `runId` names, or of the stage a round moved to), so the run's state and its id attach to the line that
    // run is actually on. A payload written before that field existed falls back to the thread whose own job carries
    // the row's run id; a row naming a run the store cannot place gets no line rather than a guessed one, and a row
    // that names no run at all keeps the newest thread, which is the only thing it could mean.
    const jobOn = (th) => (jobs && typeof jobs.get === "function" ? jobs.get(th) || null : null);
    const rowRunThread =
      String(t?.runThread || "").trim() ||
      (() => {
        const runId = String(t?.runId || "").trim();
        if (!runId) return current;
        const at = threads.find((th) => {
          const job = jobOn(th);
          // The row can name either the gateway's run id or the panel's job id (queue.js `runOfTask` matches both),
          // so the line attribution does too.
          return Boolean(job) && [job.runId, job.id].map((v) => String(v || "")).includes(runId);
        });
        return at || (threads.length === 1 ? threads[0] : "");
      })();
    const onRowRun = Boolean(rowRunThread) && thread === rowRunThread;
    // The row's OWN run is what its chip says when the row names one and the verdict came from it (queue.js's
    // `runningFlag`). A pipeline row whose verdict came from its ROUND says the round's job in the same slot: the run
    // the row names is the link it started on, and it is not the one going. On the row's own run line only. Every
    // other line answers for ITSELF, from its own newest turn in the job store: a cancelled duplicate reads
    // not-running while the row is running, and a live thread reads running while the row is parked.
    const roundLive = onRowRun && String(t?.runBy || "") === "round" && Boolean(t?.runJob) && !t?.guessed;
    const rowRun =
      onRowRun && t?.state !== "queued" && (roundLive || (t?.runId && String(t?.runBy || "") === "run"))
        ? { status: t.runStatus }
        : null;
    const own = jobOn(thread);
    const job = rowRun || own;
    const chip = queueAgentChip(job);
    // The guessing chip belongs to the line the guess was made about, which is the newest thread a row with no run id
    // has (or the thread a round names): the row's own run can be placed, a guess cannot.
    const guessLine = Boolean(t?.guessed) && t?.state === "running" && thread === String(t?.runThread || current || "");
    // THE LINE LEADS WITH WHERE THE WORK IS: `<project>:<branch>`, read before the title, the landing or the status.
    // The thread's own recorded tree wins, because two agents on one card can be in two projects; a thread the queue
    // never recorded a tree for falls back to the task's project, which the panel wrote when it cut the task. With
    // no project anywhere the line keeps its bare thread, because a guessed project reads exactly like a fact.
    const project = String(where?.project || queueProjectName(t) || "").trim();
    const threadText = project ? `${project}:${thread}` : thread;
    const label = String(assistantThreadName(thread) || "").trim();
    const named = label && label !== thread;
    const open = `data-as-qopen="${esc(thread)}" data-as-qid="${esc(String(t.id))}"`;
    const source = onRowRun ? "the run this row names" : "that thread's own newest turn in /api/jobs";
    const title = `open ${named ? `“${label}” ` : ""}(${thread})'s card and its current console turn — this agent's run is ${chip.word}, read from ${source}`;
    // What the row is ON, in the one word an id can be: the run id itself. Absent from a queued row (nothing is
    // running it), present on a running or parked one, and the record on a done one. `guessing` is the same slot with
    // the opposite claim: there is no run id, so the state above it was inferred from the tree path or the thread.
    // A pipeline row read from its round shows the ROUND's job, because that is the run the verdict was read from.
    // The run THIS line names: the row's own run on the thread the store puts it on, and the thread's own newest run
    // anywhere else. A cancelled duplicate's line carries the cancelled run's id, never the live one's.
    const ownRunId = String(own?.runId || own?.id || "");
    const chipId = onRowRun ? (roundLive ? String(t.runJob) : String(t.runId || "")) : ownRunId;
    const showRun = Boolean(chipId) && (onRowRun ? t?.state !== "queued" : true);
    const runChip = !showRun
      ? guessLine
        ? `<span class="as-task-agent-run is-guess" title="${esc(
            `no run id on this row — the running/stale verdict is a GUESS from ${t.runBy === "thread" ? `its thread (${thread})` : t.runBy === "round" ? "a thread the round names" : "a live run in its tree path"}; the next cut or resume writes the run id, and then this is evidence`,
          )}">guessing</span>`
        : ""
      : `<span class="as-task-agent-run" data-as-qrun="${esc(chipId)}" title="${esc(
          roundLive
            ? `run ${chipId} - the run the round's ${t.runStage ? `stage ${t.runStage}` : "work"} is on${t.runThread ? ` (${t.runThread})` : ""}; the row's running/stale verdict is read from the round's stage runs, not from the thread it started on`
            : onRowRun
              ? `run ${chipId} — the run this row names; ${t.state === "running" ? `its status (${t.runStatus || "unknown"}) is what the row's running/stale verdict is read from` : "kept as the record of the run this row was last on"}`
              : `run ${chipId} — this thread's own newest run in the job store (${chip.word}); it is not the run the row's verdict is read from${t.runId ? `, which is run ${t.runId}${rowRunThread ? ` on ${rowRunThread}` : ""}` : ""}`,
        )}">${esc(chipId.length > 24 ? `${chipId.slice(0, 23)}…` : chipId)}</span>`;
    // The stopped chip is a real <button>: that IS the role, the tab stop and the Enter/Space activation in one
    // element, so no `role=`/`tabindex=` has to be written onto a span. The word stays the status and the ↻ is the
    // glyph the board's own stopped pill already carries, so a reader who has pressed one recognises the other.
    const reattachWhy =
      chip.word === "exited"
        ? `a failed run can leave the gateway's admission for this session unknown, and every later turn is refused until that is settled. This press settles it (POST /api/assistants/${id}/reset) and, only when something was cleared, starts one short turn on the same thread.`
        : `press to check this assistant's session for a run the gateway never settled. Nothing wedged means nothing is started; something cleared means one short turn on the same thread.`;
    const pill = chip.button
      ? `<button type="button" class="pill pill-complete" ${open} title="${esc(`${title} — the run finished, so nothing here is being resumed`)}" aria-label="${esc(`${chip.word} — ${title}`)}">${chip.word}</button>`
      : chip.reattach
        ? `<button type="button" class="${chip.cls} pill-reattach" data-as-qreattach="${esc(thread)}" data-as-qown="${esc(id)}" data-as-qid="${esc(String(t.id))}" title="${esc(`${chip.word} — re-attach this assistant: ${reattachWhy} Nothing here restarts the panel or the gateway.`)}" aria-label="${esc(`${chip.word} — re-attach this assistant on ${thread}`)}">${chip.word}<span class="pill-again" aria-hidden="true">↻</span></button>`
        : `<span class="${chip.cls}" title="${esc(`this agent's run is ${chip.word} — read from /api/jobs, not from the task record`)}">${chip.word}</span>`;
    // THE RECORDED SESSIONS THIS CARD WENT THROUGH (queue row 1333) are drawn ONCE, under the agent rows. This
    // function answers for ONE thread and the entry point joins its answers into one stack, so only the LAST thread's
    // call appends them - judged on the last OCCURRENCE of the thread, so a list that names one thread twice still
    // draws the records once.
    const spentRows = threads.lastIndexOf(thread) === threads.length - 1 ? queueSpentRowsHtml(t, threads, jobs) : "";
    return `<div class="as-task-agent" role="button" tabindex="0" ${open} title="${esc(title)}" aria-label="${esc(title)}">
            <span class="as-agent-mark is-${esc(chip.markState)}" aria-hidden="true">${chip.mark}</span>
            <code class="as-task-agent-thread" title="${esc(threadText)}">${esc(threadText)}</code>
            ${named ? `<span class="as-task-agent-label">${esc(label)}</span>` : ""}
            ${queueAgentWhere(where)}
            ${queueGatewayChip(own)}
            ${pill}
            ${queueSessionCostHtml(own)}
            ${runChip}
          </div>${spentRows}`;
  }

  // ---- end the queue sub-tab --------------------------------------------------------------------

  // What the entry point hands on: the public surface this cut owns, the state the other two cuts are handed
  // (the read cache and the one line a refused drop leaves), and the row helpers the full card in
  // public/board/queue-detail.js calls when it draws the head.
  return {
    // the public surface: the state of a row, the order, the one card's chips and the task id's own answer
    QUEUE_LIVE, queueDropNotes, queueShown, queueWindowOf, QUEUE_MORE,
    taskOwnerOf, taskIndexRev, ensureTaskIndex, queueOpenTask,
    // the state the other two cuts read and write, handed over rather than declared twice
    queueCache, queueSeq, queueInflight, qmoveOpen, queueJobs, QUEUE_FIRST,
    queueWindowRows, queueStampOf,
    // the warm head's own record (queue row 1615): how many finished rows the read asks for, whether a view is a head,
    // what the last paint drew, and the signature a backstop read is compared against
    QUEUE_HEAD_DONE, QUEUE_HEAD_PAGE, QUEUE_MOVED_GUARD_MS, queueDoneWindow, queueIsHead, queueSeen, queueNewSincePaint, queueMarkSeen, queueViewSig,
    // the head's own pieces, called by taskCardHtml in public/board/queue-detail.js
    queueMark, queueStateName, queueStateKey, QUEUE_STATES, queueStateTitle, queueLaneChip, queueReadyChip, queueBudgetChip, queueHoldBadge, queueQuestionChip,
    queueProjectName, queueAgentHtml, queueGatewayChip, queueTaskTally, queueSpentSessions, queueSpentRowsHtml,
    // the reader's order, and the rule a drop is judged by
    queueSorted, queueDropBlocked, queueCardsIn, queueIdsIn,
  };
};