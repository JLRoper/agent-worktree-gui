// queue-detail.js - the queue pane's FULL CARD and everything behind it: the stopped chip's re-attach press, the
// pipeline and flow presses, the project and filer lines, the one card in its two modes, the paint, the two reads and
// the one write path. Cut out of public/queue-cards.js, which is entry 8 of
// docs/reports/module-separation-2026-11-28.html's split plan (public/board/queue-detail.js, the report's
// 530-1,099 of a 1,307-line file).
//
// WHY THIS FILE EXISTS. The report splits queue-cards.js three ways so that a row that changes a chip, a row that
// changes the drag and a row that changes the card's markup stop opening the same file. This is the third cut and the
// biggest: the card itself and the state machine around it. The report calls it "the stopped chip and the full card";
// what it also carries is the PAINT (renderAssistantQueue), the two reads that feed it (loadQueue, loadQueueJobs) and
// the one POST every press on a row goes through (queueAct) - the card cannot be drawn without them, and they are
// what a row editing the card's markup needs to read.
//
// WHAT IS HERE
//
//   the stopped chip            queueReattach and its per-card note: the press that settles a wedged session and
//                               starts one short turn, and the sentence saying which of the three things happened.
//   the card's own pieces       the pipeline chip and its flow press, the project a card is about (read back from
//                               public/board/queue-row.js), who filed it, and the re-attach note.
//   the one card                taskCardHtml in its two modes: "full" is the queue pane's row (draggable while
//                               queued, the four state presses, the move popover, the pipeline and flow presses and
//                               the disclosure), "compact" is the Initiatives tab's read-only copy of the same head
//                               and facts, with every control left out.
//   the pane's four states      queuePaneState, queueStateHtml and queueMoreHtml: error, missing, loading, idle, and
//                               the one control under the list that appends the next slice of finished history.
//   the paint                   renderAssistantQueue: what is drawn, from the cache, on the file's own stamp.
//   the shape's warm-up         warmQueueCardLayout: one card laid out in a hidden box of its own width, once per page
//                               load at an idle moment after the first paint, so the first Queue switch does not pay
//                               the card shape's first-ever layout inside the press (queue row 1444).
//   the reads and the write     loadQueue, loadQueueJobs and queueAct: the two reads and the one POST every press on
//                               a row goes through.
//   the picker                  paintQueueMove, closeQueueMove and toggleQueueMove over the one open-Move record.
//
// WHAT IT REACHES OUT FOR (by name, at call time, exactly as before the move)
//
//   the panel's own helpers     asPost, setErr, sessionById, assistantIds, isAssistant, activeSessionId, hostFor,
//                               paneIdFor, typingInside and applyAssistant, from public/assistant.js's IIFE, handed
//                               in as this factory's argument.
//   the row cut                 the read cache and the one line a refused drop leaves, the sequence and in-flight
//                               records, the job map, the open-picker record, the window's constants and helpers, the
//                               head's own pieces (queueMark, queueStateName, queueStateTitle, queueLaneChip,
//                               queueHoldBadge, queueQuestionChip, queueAgentHtml) - all read
//                               back from public/board/queue-row.js under the spellings they had in the one closure.
//                               (queueProjectName stays in that cut: the agent line is its caller since queue row 1016
//                               took the project word off the meta row.)
//   the drag cut, one question  `dragLive()`: is a gesture live? A repaint while one is would take the card out from
//                               under the pointer. It is asked through `deps.later` because the drag cut is built
//                               after this one, and it is the only line of moved code whose text changed.
//   esc, state, apiFetch        public/app.js's escaping, page state and fetch wrapper; relTime and CSS likewise
//                               resolve from the page at call time and are not passed.
//
// THE LOAD CONTRACT. This file declares ONE thing: a factory. public/index.html loads it before public/queue-cards.js,
// and that entry point builds it after the row cut (whose names it reads) and before the drag cut. Nothing here reads
// an app.js binding while it loads. The queue sub-tab marker pair below is the test harnesses' slice, kept verbatim so
// the existing slice tests still find the code they drive.


window.WMApp = window.WMApp || {};
window.WMApp.queueDetail = function queueDetail(deps) {
  "use strict";
  const {
    asPost, setErr, sessionById, assistantIds, isAssistant, activeSessionId,
    hostFor, paneIdFor, typingInside, applyAssistant,
  } = deps;
  const { row, later } = deps;
  const { dragLive } = later;
  // The row cut's state and its head pieces, read back under the spellings the bodies below already use.
  const {
    queueCache, queueSeq, queueInflight, qmoveOpen, queueJobs, queueDropNotes, QUEUE_FIRST, QUEUE_MORE,
    queueSorted, queueWindowRows, queueWindowOf, queueStampOf, queueMark, queueStateName, queueStateKey, QUEUE_STATES, queueStateTitle,
    queueLaneChip, queueReadyChip, queueBudgetChip, queueHoldBadge, queueQuestionChip, queueAgentHtml,
    queueTaskTally,
    // THE WARM HEAD's record (queue row 1615), owned by the row cut and read here: how many finished rows a read asks
    // for, whether a view is a head, what the last paint drew, and the signature a backstop read is judged by.
    QUEUE_HEAD_DONE, QUEUE_HEAD_PAGE, QUEUE_MOVED_GUARD_MS, queueDoneWindow, queueIsHead, queueNewSincePaint, queueMarkSeen, queueViewSig,
  } = row;

  // ---- the queue sub-tab ------------------------------------------------------------------------

  // ---- the no wave offer: one record per assistant ------------------------------------------------
  //
  // A row whose own `waveId` is absent is drawn with a "no wave" chip (queueNoWaveChip), and the chip and the add form
  // are two doors to the SAME offer: the candidate waves and initiatives for that row's project, ranked server-side
  // (lib/wave-suggest.js) on the row's project, its files and its title words. The record below is what both fill and
  // what the block under the pane header draws, so a row just filed and a row whose chip was pressed cannot show two
  // different lists.
  //
  // Nothing here writes. The one attach is the queue's edit door (`data-as-qact="wave"`), pressed by the reader on a
  // candidate, and the row that files with no wave keeps no wave until that press. Keyed by assistant id, so a
  // repaint of another pane cannot show one assistant's offer on another's queue.
  const queueWaveSuggest = new Map(); // assistantId -> { taskId, title, suggest, loading, error }

  // ---- THE ARCHIVE'S PAGES (queue row 1616) ---------------------------------------------------------
  //
  // WHAT THE PRESS DOES NOW. The head carries the newest 30 finished rows; everything under them is the ARCHIVE, and it
  // is read one page at a time (`GET /api/assistant/queue?done=30&before=<cursor>`), appended to the pane, and never
  // re-read as a bigger head. The press itself is the one the pane already had: public/assistant.js raises the pane's
  // window by QUEUE_MORE and repaints, and that file is outside this row's list - so this paint reads the raised window
  // as "the reader has asked for this many finished rows" and buys the difference with page reads. One press, one read,
  // thirty more rows; a jobs frame or the 4 s backstop buys nothing, because no window moved.
  //
  // WHY THE ROWS ARE HELD HERE AND NOT IN THE CACHE. The cache holds ONE answer - the head - and every read replaces it.
  // A page is a different fact: a slice of one moment, only ever appended to, and it has to survive the head read that
  // replaces the view. So the pages live in their own per-assistant record and the paint merges them UNDER the head's
  // rows, keeping one copy of a row that is in both - the head's, because that is the fresher read - which is what
  // stops a row that settled between two pages from being drawn twice.
  const queueOlder = new Map(); // assistantId -> { rows, cursor, more, remain, pages, attempts, loading, error, inflight, at }
  function queueOlderOf(id) {
    const key = String(id || "");
    let rec = queueOlder.get(key);
    if (!rec) {
      rec = { rows: [], drawn: [], cursor: null, more: null, remain: null, pages: 0, attempts: 0, loading: false, error: null, inflight: null, at: 0 };
      queueOlder.set(key, rec);
    }
    return rec;
  }
  // HOW MANY PAGES THE READER HAS ASKED FOR: the pane's own window, in the head's page arithmetic (QUEUE_HEAD_DONE to
  // start, QUEUE_HEAD_PAGE per press). It is read from `queueDoneWindow` so a press means here exactly what it means
  // everywhere else in the pane, and nothing here keeps a press count of its own that could drift from it.
  const queuePagesWanted = (id) => Math.max(0, Math.round((queueDoneWindow(id) - QUEUE_HEAD_DONE) / QUEUE_HEAD_PAGE));
  // THE CURSOR THE NEXT PAGE ASKS FROM: the row this pane's own pages stopped at, else the cursor the head's answer
  // carried under its page (`queue.page.next`), else the id of the head's oldest finished row - which the route accepts
  // as a cursor on its own, so a server that predates `page` still pages instead of failing.
  function queueOlderCursor(id, view) {
    const rec = queueOlderOf(id);
    if (rec.cursor) return rec.cursor;
    const next = String(view?.page?.next || "");
    if (next) return next;
    const done = (Array.isArray(view?.tasks) ? view.tasks : []).filter((t) => t && t.state === "done");
    if (!done.length) return null;
    const oldest = done.reduce((a, b) => (Number(a.id) <= Number(b.id) ? a : b));
    return String(oldest.id);
  }
  // THE LIST A HEAD PAINTS: the view's own rows, then every page row the pane holds that the view does not already
  // carry. A row that settled between two pages can be in both, and the head's copy wins.
  function queueOlderMerged(id, view, rows) {
    const rec = queueOlderOf(id);
    const list = Array.isArray(rows) ? rows : [];
    if (!rec.rows.length) return list;
    const held = new Set(list.map((t) => String(t && t.id)));
    return [...list, ...rec.rows.filter((t) => !held.has(String(t && t.id)))];
  }

  // The chip's press: one read (GET /api/assistant/queue/suggest) and the block. A refused read is drawn as its own
  // sentence rather than as "no wave matches", which is the one answer this must never invent.
  async function openQueueWaveSuggest(own, taskId) {
    const id = String(own || "");
    const task = String(taskId || "");
    if (!id || !task) return;
    const prev = queueWaveSuggest.get(id);
    queueWaveSuggest.set(id, {
      taskId: task,
      title: prev && String(prev.taskId) === task ? prev.title : "",
      suggest: null,
      loading: true,
      error: null,
    });
    renderAssistantQueue(id);
    try {
      const r = await apiFetch(`/api/assistant/queue/suggest?assistantId=${encodeURIComponent(id)}&task=${encodeURIComponent(task)}`);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      queueWaveSuggest.set(id, { taskId: task, title: String(d.title || ""), suggest: d.suggest || null, loading: false, error: null });
    } catch (err) {
      queueWaveSuggest.set(id, { taskId: task, title: "", suggest: null, loading: false, error: String((err && err.message) || err) });
    }
    renderAssistantQueue(id);
  }

  // The add door's answer carries the offer already (queue-ops.js `queueMutate`), so a filed row shows it without a
  // second read. The row is unchanged: this only says what it could join.
  function showQueueWaveSuggest(own, task, suggest) {
    const id = String(own || "");
    if (!id || !suggest) return;
    queueWaveSuggest.set(id, {
      taskId: String(task?.id ?? ""),
      title: String(task?.title || ""),
      suggest,
      loading: false,
      error: null,
    });
    renderAssistantQueue(id);
  }

  function closeQueueWaveSuggest(own) {
    const id = String(own || "");
    if (!id) return;
    if (queueWaveSuggest.delete(id)) renderAssistantQueue(id);
  }

  // The offer, as the pane draws it under its header: the row it is about, one press per candidate, the attach that
  // each press makes, and the plain sentence when nothing matched. A wave with no position (a hand-written record)
  // falls back to its id, never to "W1" - the sequence number is the reader's and this will not invent one.
  //
  // `given` is the record to draw when the caller already holds it: the pane passes nothing (the map above is the
  // answer it just stored) and a test passes the answer it was handed, so the block's markup is driven without a
  // fetch and without the page around it.
  function queueWaveSuggestHtml(id, given = null) {
    const rec = given && typeof given === "object" ? given : queueWaveSuggest.get(id);
    if (!rec) return "";
    const tag = `#${esc(String(rec.taskId || ""))}`;
    const dismiss = `<button type="button" class="as-qquiet" data-as-qact="wave-close" data-as-qown="${esc(id)}" title="close this offer - the row is unchanged and keeps its place in the queue">close</button>`;
    if (rec.loading) {
      return `<div class="as-qwave-suggest" data-as-qwsuggest="${tag}" role="status"><b>${tag}</b> <span class="as-qwave-said">reading the candidate waves…</span>${dismiss}</div>`;
    }
    if (rec.error) {
      return `<div class="as-qwave-suggest is-bad" data-as-qwsuggest="${tag}" role="status"><b>${tag}</b> <span class="as-qwave-said">the candidate waves could not be read: ${esc(rec.error)}</span>${dismiss}</div>`;
    }
    const s = rec.suggest || {};
    const waves = Array.isArray(s.waves) ? s.waves : [];
    const title = String(rec.title || s.task?.title || "").trim();
    const head = `<b>${tag}${title ? ` ${esc(title)}` : ""}</b> <span class="as-qwave-said">${
      waves.length
        ? "no wave yet - these are the open waves ranked on its project, its files and its title. Nothing is applied until you pick one."
        : `${esc(String(s.said || "no open wave matches this row - it files exactly as it is."))}`
    }</span>`;
    if (!waves.length) return `<div class="as-qwave-suggest" data-as-qwsuggest="${tag}" role="status">${head}${dismiss}</div>`;
    const picks = waves
      .map((w) => {
        const at = Number(w.position) > 0 ? `W${Number(w.position)}` : String(w.waveId || "").slice(0, 18);
        const label = `${at}${w.title ? ` ${w.title}` : ""}`;
        const inTitle = w.initiativeTitle ? ` · ${w.initiativeTitle}` : "";
        const why = String(w.why || "").trim();
        const hint = `attach ${tag} to ${label}${inTitle}${why ? ` (${why})` : ""} - this is a suggestion and this press is the write: nothing has moved yet`;
        return `<button type="button" class="as-qwave-pick" data-as-qact="wave" data-as-qown="${esc(id)}" data-as-qid="${esc(String(rec.taskId || ""))}" data-as-qwave-id="${esc(String(w.waveId || ""))}" title="${esc(hint)}" aria-label="${esc(hint)}"><span class="as-qwave-label">${esc(label)}</span>${inTitle ? `<span class="as-qwave-init">${esc(inTitle)}</span>` : ""}${why ? `<span class="as-qwave-why">${esc(why)}</span>` : ""}</button>`;
      })
      .join("");
    return `<div class="as-qwave-suggest" data-as-qwsuggest="${tag}" role="group" aria-label="candidate waves for ${tag}">${head}${dismiss}<div class="as-qwave-list">${picks}</div></div>`;
  }

  // THE NO WAVE CHIP (queue row 1243). Work that has not been put in a plan yet is not a fault: the chip says the
  // fact and is the link that fixes it, and its title says both. It draws on every OPEN card and never on a done one
  // (a closed row's membership is history), which is also the population the digest counts. On the full card it is a
  // BUTTON; the compact card is read-only by construction, so there it is the same chip as a span with the same
  // title, and a press on it opens the row in its real queue like every other press on that card.
  function queueNoWaveChip(t, id, press = true) {
    // CLOSED WORK KEEPS NO MEMBERSHIP CHIP (queue row 1780 includes abandoned with done): a wave is a plan for work that
    // is going to run, so a row that landed or was dropped reads its membership as history, and offering it to a plan
    // would be the pane proposing to schedule work nobody will do.
    if (t?.state === "done" || t?.state === "abandoned") return "";
    if (String(t?.waveId ?? "").trim()) return "";
    const title =
      "no wave - no wave names this row, and it is filed exactly as it is. Press to see the candidate waves and initiatives for its project, ranked on the row's project, its files and its title words; nothing is applied until you pick one.";
    return press
      ? `<button type="button" class="as-task-init as-task-nowave is-none" data-as-qwave-open="" data-as-qid="${esc(String(t.id))}" data-as-qown="${esc(id)}" title="${esc(title)}" aria-label="${esc(title)}">no wave</button>`
      : `<span class="as-task-init as-task-nowave is-none" title="${esc(title)}">no wave</span>`;
  }


  // A ROW THAT RAN, AND WHERE ITS TREE IS (queue row 1789). A finished row's binding is cleared when its directory is
  // removed (lib/queue-prune.js), so a card that drew nothing left the reader with no way to tell "this landed in a tree
  // that is gone" from "this ran in no tree at all" - and the second is the defect the wave read was stuck on. The
  // server derives both facts once, in lib/assistant/queue-read.js (`treeRecorded` / `treeGap`), so this file draws what
  // it was handed and stats nothing.
  //
  //   tree recorded  - a quiet chip: the row's own record still names the tree it ran in (its cut, an attempt, its walk
  //                    or its per-agent map), and the title says which field, so nobody reads a dead path as a live one
  //   ran with no tree - the loud one: the row ran and NOTHING on its record names a tree, which is the keyless cut
  //                    itself, and a wave holding it cannot pin its lane
  function queueTreeGapChip(t) {
    if (!t || (t.state !== "done" && t.state !== "parked")) return "";
    if (t.treeGap) {
      const title =
        "this row ran and its record names no tree anywhere - no binding, no cut, no run attempt, no tree walk and no per-agent tree. The panel cannot say where the work happened, and a wave that holds this row cannot pin its lane to what it produced. It is a keyless cut, recorded rather than guessed.";
      return `<span class="as-task-init as-task-treegap is-missing" data-as-qtreegap="missing" title="${esc(title)}">ran with no tree</span>`;
    }
    const recorded = t.treeRecorded && typeof t.treeRecorded === "object" ? t.treeRecorded : null;
    if (!recorded || !String(recorded.path || "").trim()) return "";
    const where = String(recorded.path);
    const from = String(recorded.from || "record");
    const title = `the binding was cleared when ${where} was removed from disk, and this row's own record still names it (its ${from}). The tree is history: the row is not IN it, and a wave reads it to know where the work happened.`;
    return `<span class="as-task-init as-task-treegap is-recorded" data-as-qtreegap="recorded" data-as-qtreefrom="${esc(from)}" title="${esc(title)}">tree recorded</span>`;
  }


  // ---- the stopped chip's press: re-attach this assistant, then say what happened --------------------------------
  //
  // A card can read EXITED for a run the gateway never finished settling: the session's admission is still `unknown`,
  // so the fence stands and the next turn is refused before it starts. `POST /api/assistants/:id/reset` is the call
  // that settles that fence — the same one Settings' reset row makes — and this press adds only what that row cannot:
  // one short turn on the same thread once the fence is gone, and the sentence on the card saying which of the three
  // things happened.
  //
  // What it must never do, and does not: restart the panel or the gateway (no route here touches either), touch
  // another assistant (every call carries THIS card's own id), or start a run when nothing was cleared — an idle
  // assistant whose chip merely reads not-running has nothing to re-attach, and a turn there would be a second run
  // over healthy work. A refusal is printed verbatim: a press that answers nothing is a press that lied.
  const REATTACH_TEXT = "you were re-attached after an exit; continue";
  const queueReattachNotes = new Map(); // `${assistantId}:${taskId}` -> { text, tone }
  const queueReattachInFlight = new Set(); // assistant ids with a reset out: one press, one reset
  const queueReattachKey = (own, id) => `${own}:${id}`;

  // What the last press on this card answered, held per CARD so the repaint the answer asks for cannot erase it.
  function queueReattachNoteHtml(own, id) {
    const n = queueReattachNotes.get(queueReattachKey(own, id));
    if (!n) return "";
    return `<div class="as-task-note is-${esc(n.tone)}" role="status" title="${esc(n.text)}">${esc(n.text)}</div>`;
  }

  async function queueReattach(own, id, btn = null) {
    const assistantId = String(own || "");
    if (!assistantId) return;
    const key = queueReattachKey(assistantId, id);
    const note = (text, tone) => {
      queueReattachNotes.set(key, { text, tone });
    };
    // A second press while the first is still out asks the SAME question, so it is answered from the flight already
    // running rather than putting a second reset on the wire — the route's own single-flight would answer 409, and a
    // 409 the reader caused by double-clicking is noise, not a verdict.
    if (queueReattachInFlight.has(assistantId)) {
      note("one reset is already running for this assistant — nothing was sent twice", "info");
      renderAssistantQueue(assistantId);
      return;
    }
    queueReattachInFlight.add(assistantId);
    if (btn && btn.isConnected) {
      btn.disabled = true;
      btn.classList.add("is-starting");
    }
    try {
      const answer = await asPost(`/api/assistants/${encodeURIComponent(assistantId)}/reset`, {
        dryRun: false,
        reason: "the reader pressed EXITED",
      });
      // A 200 that is not `ok` is the route's INCOMPLETE verdict (some rows settled, the fence still standing): its
      // own sentence is the answer, exactly as a 4xx's is.
      if (answer?.ok !== true) {
        note(String(answer?.error || "the reset answered without a verdict — nothing here says what was cleared"), "bad");
        return;
      }
      const cleared = Array.isArray(answer?.cleared?.admissions) ? answer.cleared.admissions.length : 0;
      const wakes = Array.isArray(answer?.cleared?.wakes) ? answer.cleared.wakes.length : 0;
      const watches = Array.isArray(answer?.cleared?.watches) ? answer.cleared.watches.length : 0;
      if (!cleared) {
        // Nothing was fenced. A turn here would start a run over a session that had nothing wrong with it, so the
        // press reports the truth and stops — the one no-op this control is allowed to have, said out loud.
        const also = wakes || watches ? ` — it did drop ${wakes} queued wake(s) and ${watches} watch(es)` : "";
        note(`nothing was wedged${also} — no run was started`, "info");
        return;
      }
      // The fence is gone. ONE short turn on this assistant's own thread; its run id is what the card says started.
      try {
        const turn = await asPost("/api/assistant/say", { text: REATTACH_TEXT, assistantId });
        const run = String(turn?.job?.runId || turn?.job?.id || "");
        note(`cleared ${cleared} wedged run(s), run ${run || "(no id yet)"} started`, "good");
      } catch (err) {
        // Cleared, but nothing started: claiming a run here would be a lie the reader would act on.
        note(`cleared ${cleared} wedged run(s), but the wake was refused — ${String((err && err.message) || err)}`, "bad");
      }
    } catch (err) {
      // The route's refusal, verbatim — its 409 `error` is written for the reader.
      note(String((err && err.message) || err), "bad");
    } finally {
      queueReattachInFlight.delete(assistantId);
      if (btn && btn.isConnected) {
        btn.disabled = false;
        btn.classList.remove("is-starting");
      }
      // The chip's word comes from /api/jobs and the note from the map above, so the repaint reads both again.
      void loadQueueJobs();
      renderAssistantQueue(assistantId);
    }
  }

  // The row's pipeline press. It draws what the RECORD says — the contract's `pipelineRun` (lib/task-pipeline.js), as it
  // is stored — because the row has no bundle: resolving it is the window's read, one press away. Every task gets one.
  // A task with no assignment is on the DEFAULT path, and the window is where that path is explained; a row with no
  // press would make the explanation unreachable.
  function queuePipelineChip(t, id) {
    const run = t?.pipelineRun;
    const object = run && typeof run === "object" && !Array.isArray(run) ? run : null;
    const pipeline = object && typeof object.pipeline === "string" ? object.pipeline.trim() : "";
    const stage = object && typeof object.stage === "string" ? object.stage.trim() : "";
    const words = pipeline
      ? `pipeline ${pipeline}${stage ? ` · ${stage}` : ""}`
      : run == null
        ? "assistant decides"
        : object
          ? "pipeline: unresolved — no pipeline named"
          : "pipeline: unresolved — unreadable record";
    const title = pipeline
      ? `pipeline ${pipeline}${stage ? `, stage ${stage}` : ""} — open the pipeline window: every stage in order, where this task is, the gate that ended the stage before it, and the control that moves it`
      : run == null
        ? "no pipeline is assigned — the assistant decides; open the pipeline window to put this task on a pipeline or read what the default path means"
        : `the pipeline record is ${JSON.stringify(run)} — open the pipeline window to see why it cannot be read (it is NOT treated as the default path)`;
    return `<button type="button" class="as-task-pipe" data-as-qpipe="${esc(String(t.id))}" data-as-qown="${esc(id)}" title="${esc(title)}" aria-label="${esc(title)}">${esc(words)}</button>`;
  }

  // THE TASK'S INITIATIVE, on the pipeline chip's line and BEFORE it (queue row 928). The fact comes off the RECORD the
  // same way the pipeline's does: lib/initiative-task.js resolves the task's worktree and threadTrees against the
  // initiatives store on the queue read, so this draws what the panel said rather than making the page read a second
  // store. One chip per initiative, in the store's position order, and ONE muted "no initiative" chip when there is
  // none OR the store could not be read: a silent absence would read as "no initiative" when it may be "cannot tell",
  // which is why the reason rides in the title. Pressing a chip is public/assistant.js's own opener: the Initiatives
  // tab, that card unfolded, scrolled to and flashed once.
  function queueInitiativeChips(t, id) {
    const list = Array.isArray(t?.initiatives) ? t.initiatives.filter((i) => i && i.id && i.title) : [];
    // THE WAVE FILING THE READER HAS NOT ANSWERED (queue row 1198). The wave's chip above says which piece of work the
    // row belongs to; this says whether the row's TREE is actually in it. Only a filing that is not a fact draws:
    // `attached` is already visible as the tree on the initiative card, and a check that the card and the row agree is
    // the initiative tab's own read. Muted like the "no initiative" chip, and the title carries the card it waits on.
    const filing = t?.initiativeAttach && typeof t.initiativeAttach === "object" ? t.initiativeAttach : null;
    const state = filing ? String(filing.state || "").trim().toLowerCase() : "";
    const filingChip =
      state === "asked"
        ? `<span class="as-task-init is-none" title="the wave's filing of this row's tree is waiting on permission card ${esc(String(filing.requestId || "(none)"))} in the dock - the tree is not in the initiative until the reader answers">filing waits on your answer</span>`
        : state === "denied"
          ? `<span class="as-task-init is-none" title="the filing was denied, so this row's tree stays out of the initiative">filing denied</span>`
          : state === "expired"
            ? `<span class="as-task-init is-none" title="the question expired without an answer, so this row's tree stays out of the initiative">filing expired</span>`
            : "";
    if (!list.length) {
      const why = String(t?.initiativesWhy || "").trim() || "no initiative holds this task's worktree";
      const title = `no initiative: ${why} - open the Initiatives tab to see the whole map, or to file this task's worktree under one`;
      return `<button type="button" class="as-task-init is-none" data-as-qinit="" data-as-qown="${esc(id)}" title="${esc(title)}" aria-label="${esc(title)}">no initiative</button>${filingChip}`;
    }
    return (
      list
        .map((i, n) => {
          const at = Number(i.position) > 0 ? Number(i.position) : n + 1;
          const title = `initiative ${i.title}, position ${at} - open the Initiatives tab with this card unfolded, scrolled to and flashed once`;
          return `<button type="button" class="as-task-init" data-as-qinit="${esc(String(i.id))}" data-as-qown="${esc(id)}" title="${esc(title)}" aria-label="${esc(title)}">${esc(i.title)}</button>`;
        })
        .join("") + filingChip
    );
  }

  // The row's FLOW press, beside the pipeline chip. The chip opens the pipeline WINDOW (where the task is assigned and
  // where every stage's artifact and gate is spelled out); this opens the flow the window cannot draw at row width:
  // the whole sequence left to right, the gates as notches, a capped loop as an arc, and where this task is. Both
  // read the same answer; neither writes anything, and the press is a glyph so the row stays narrow.
  function queueFlowButton(t, id) {
    return `<button type="button" class="as-qflow" data-as-qflow="${esc(String(t.id))}" data-as-qown="${esc(id)}" title="the pipeline flow — every stage left to right, gates as notches, a capped loop as an arc, and where this task is. It reads only: the chip beside it is where the task is assigned." aria-label="open the pipeline flow">⇢</button>`;
  }

  // WHO FILED a row, when that is somebody other than the reader who is looking at it. `createdBy` is the `by` the
  // write carried, which is the route's designed mechanism for a cross-assistant file and the only trace of it on the
  // row: without this line a row Assistant #4 put in this queue is indistinguishable from one the reader typed. The
  // name is the session's own when the panel knows the id, else the number the id carries ("assistant-4" reads
  // "Assistant #4"), else the id as written. Two filers draw nothing because they are the ordinary case rather than a
  // fact about the row: `reader` (the route's default, and what this page's own Add form posts) and the assistant
  // whose queue this is (a row it filed for itself). "Came from outside this queue" is the one thing the line says.
  function queueFiledBy(t, id) {
    const by = String(t?.createdBy || "").trim();
    if (!by || by === "reader" || by === String(id || "")) return null;
    const named = sessionById(by)?.name;
    if (named) return named;
    const n = /^assistant-(\d+)$/.exec(by);
    return n ? `Assistant #${n[1]}` : by;
  }

  // THE AGENT THE CARD OPENS, and the one a compact card names. `threads[]` is the record's whole history and its LAST
  // entry is the newest LINK; `runThread` is the server's own answer for the thread the row's run is on, and it is
  // present on a DONE row too, where the attempt that finished is the only attempt there is to name (queue row 1193).
  // So the rule is the run's thread on ANY row, with the newest link as the fallback for a record that names no run -
  // not only on a running row, where the old rule left a finished row pointing at a cancelled duplicate.
  function cardRunThread(t, list) {
    const onRun = String(t?.runThread || "").trim();
    if (onRun) return onRun;
    return Array.isArray(list) && list.length ? String(list[list.length - 1] || "") : "";
  }

  // One row, read in this order: WHAT the row is (its title), its STATE in a word, and WHAT IT IS WAITING ON — a
  // lane head, a hold, a question, a skipped file, a stopped run. Those are the head, on one line, at full contrast;
  // the marker is the accent beside them, never the only word for the state. The agents, project and PR follow on
  // one facts line, and everything a reader needs only after that question — the tree, the files, the attempts and
  // the task's own detail — sits behind the row's own closed disclosure. Printing all of it is what made one row
  // 166 px tall and put its reason under a paragraph of rationale.
  //
  // ONE CARD, TWO MODES, AND NO SECOND COPY OF IT. `t` is a queue row and `mode` says who is drawing it:
  //
  //   "full"     the queue pane's own row: draggable while queued, the four state presses, the move popover, the
  //              pipeline and flow presses, the re-attach press, and the disclosure that folds the tree, the files
  //              and the detail.
  //   "compact"  the Initiatives tab's Assistants section, where a reader wants to recognise the card he knows from
  //              the queue rather than read a second, plainer listing of the same rows: the SAME head and facts
  //              markup and the same classes, so the same styles, with every control left out - no drag class, no
  //              inline form, no per-row button, no disclosure. The whole title rides in title= and the compact
  //              card's own CSS is what cuts it to one line, so nothing here truncates the text.
  //
  // `kit` carries what a pane has and a row does not: `own` (the assistant whose queue this is - every data-as-qown,
  // and the id a compact card's press opens), `jobs` (the agent statuses by thread), `byId` (the rows by id a hold's
  // sentence names) and `alerts` (the assistant's own question chips). A mode this function does not know draws the
  // full card: a typo must not silently drop every control.
  function taskCardHtml(t, mode = "full", kit = {}) {
    const compact = mode === "compact";
    const id = String(kit.own || "");
    const jobs = kit.jobs || null;
    const byId = kit.byId instanceof Map ? kit.byId : new Map();
    const alerts = Array.isArray(kit.alerts) ? kit.alerts : [];
    const mark = queueMark(t.state);
    const state = queueStateName(t.state);
    // THE STORED WORD AND THE PANE'S KEY FOR IT (queue row 1780). A known state's key IS its word, so every `is-` class
    // a known row wears is byte for byte the one it wore before. A word outside the door's six gets the key `unknown`,
    // a token a stylesheet and a selector can hold, while `state` carries the NAME the chip prints - `unknown (<the
    // word>)` - so the row quotes what the file actually holds instead of being filed under a state nobody wrote.
    const stateKey = queueStateKey(t.state);
    const storedState = String(t.state ?? "");
    // AN ABANDONED ROW IS CLOSED BY A PERSON, AND THAT IS ITS WORD (queue row 1780). It outranks `capped` and `stale`:
    // both describe a run, and the run is no longer what the row is about. The note under the head prints the required
    // reason, so the word here and the sentence there cannot disagree about what happened to the work.
    const abandonedRow = storedState === "abandoned";
    // A stale row IS a running row nothing is running any more: the WORD says so where the state is read, instead
    // of a blue marker contradicting the amber sentence underneath it.
    //
    // A CLOSED NOTICE HAS ITS OWN WORD (queue row 1387). Its `state` is done, and `done` is the reading the row count
    // used to tell: a notice the panel filed, no agent ever touched, was indistinguishable from work that landed. The
    // flag the filing wrote says what the close WAS, so a closed notice reads `notice` and the chip is drawn in the
    // quiet style rather than the done green. A notice that is still OPEN keeps its real state (queued), because that
    // is what a reader acts on; the facts line below says what the row is either way.
    const stateWord = abandonedRow ? "abandoned" : t.capped ? "capped" : t.stale ? "stale" : t.notice && t.state === "done" ? "notice" : state;
    // A CAPPED ROW WEARS THE PARKED CHIP'S OWN FACE (queue row 1625): amber, because the row is stopped and waiting on
    // one press. Its WORD is its own ("capped"), because "parked" is a decision somebody made and this is a budget that
    // ran out; the class only picks the colour, and a chip rule of its own would be a sheet edit for one word. An
    // abandoned row draws its OWN class (`is-abandoned`) and a word the pane cannot place draws `is-unknown`: neither
    // borrows a state's face, because a chip coloured as another state is the defect this row is about, one layer down.
    const stateChip = abandonedRow ? "abandoned" : t.capped ? "parked" : t.notice ? "notice" : stateWord === "stale" ? "stale" : stateKey;
    // `threads` is the record's whole history and `thread` its legacy field, which names the attempt the row is on
    // NOW (a queue file written before the list existed still draws one agent row). The CURRENT run is what a click on
    // the body (rather than on a sub-row) opens, and `cardRunThread` is that decision: the newest link, unless the
    // server said which thread the row's run is on (`runThread`) - which is the live attempt on a running row and the
    // attempt that FINISHED on a done one, where the newest link can be a cancelled duplicate (queue rows 1189, 1193).
    const list = Array.isArray(t.threads) && t.threads.length ? t.threads.filter(Boolean) : t.thread ? [t.thread] : [];
    const current = cardRunThread(t, list);
    // THE HEAD, one piece of markup for both modes: the marker, the id, the state in a word, and the TITLE.
    // Queue row 1284 moved the title up here, immediately after the status chip. Queue row 1302 makes it ONE LINE: the
    // head is a flex row (public/queue.css) whose three identity pieces are `flex: none`, and the title is the row's one
    // flexible item with `min-width: 0`, no wrap, hidden overflow and an ellipsis, so the ellipsis lands where the width
    // runs out and moves out as the card widens. THE PRESSES DO NOT MOVE - they are the card's own actions column
    // (.as-task-actions, a sibling of the body), which never shrinks, so the title takes the squeeze and never the
    // buttons. The two modes differ only in their own rules: the compact card cuts the title the same single line.
    // Every chip stays on the meta line under the head (queue row 978), so the head is identity, state and title.
    // The whole title is on the element's own native title= (hover) AND on aria-label= with the same text, so hover and
    // assistive technology both get it whole; nothing here truncates the text, so a copy takes the title the queue holds.
    // ROW 1302 NEEDED A SIXTH FILE FOR THE aria-label=: test/assistant-queue-ui.test.js:571 anchored the span's exact
    // attribute sequence (`class`, then `title`, then `>`) and refused a second attribute. The reader widened the row by
    // that one assertion line rather than lose the attribute, and the markup pin now carries both.
    const titleHtml = `<span class="as-task-title" title="${esc(t.title)}" aria-label="${esc(t.title)}">${esc(t.title)}</span>`;
    // THE NEW MARK (queue row 1615). A row whose id arrived after this pane's LAST PAINT wears one quiet chip, so a task
    // filed while the reader was watching is not silently one card among thirty. It borrows the pane's own quiet chip
    // face (`.as-qrefresh`, public/queue.css) rather than adding a rule: the queue sheet is measured by the CSS split's
    // pin, and one 10px word is not worth a re-pin. `data-as-qnew` is what a test and a reader's own eye can find.
    const freshChip = (kit.fresh instanceof Set ? kit.fresh.has(String(t.id)) : kit.fresh)
      ? `<span class="as-qrefresh" data-as-qnew="1" title="this row's id was handed out after this list was last painted - it arrived while you were reading, and its own counts line above has already moved">new</span>`
      : "";
    const headHtml = (chips) => `<div class="as-task-head">
              <span class="as-task-mark is-${esc(stateKey)}" aria-hidden="true">${mark}</span>
              <b class="mono">#${esc(String(t.id))}</b>
              <span class="as-task-state is-${esc(stateChip)}" title="${esc(queueStateTitle(t, compact))}">${esc(stateWord)}</span>
              ${titleHtml}
              ${chips}
            </div>`;
    if (compact) {
      // THE COMPACT CARD. Read-only by construction: it draws no press, carries no data-as-qact, no drag class and no
      // disclosure, and the one control it has is the press its CALLER puts on it (the Initiatives pane jumps to the
      // row in its real queue). The agent line is the thread alone, with no chip: the run's status is read from
      // /api/jobs by the queue pane, and a compact card that guessed one would be the second opinion this mode exists
      // to avoid. `data-init-act` is the Initiatives tab's own rule that a press here acts on the card rather than
      // folding the initiative around it.
      const agent = current
        ? `<span class="as-task-agent" title="the agent on this task - its thread; open the card to see the run's own status"><code class="as-task-agent-thread">${esc(current)}</code></span>`
        : t.notice
          ? `<span class="as-task-agent is-none is-notice" title="a notice, not a job: the panel filed this row for a collision between live trees (or for the order it settled), so no agent is recruited and no tree is cut - closing it answers the notice, it does not land work">panel notice</span>`
          : `<span class="as-task-agent is-none" title="nothing has run this task yet">no agent yet</span>`;
      const when = t.at
        ? `<span class="as-task-when" title="last activity ${esc(String(t.at))}">${esc(relTime(t.at))} ago</span>`
        : `<span class="as-task-when" title="the queue row carries no timestamp">no time recorded</span>`;
      return `<div class="as-task is-compact${t.state === "done" ? " is-done" : ""}" data-as-qrow="${esc(String(t.id))}" data-as-qstate="${esc(storedState)}" data-as-qown="${esc(id)}" data-as-qthread="${esc(current)}" data-init-task-card="${esc(String(t.id))}" data-init-task-own="${esc(id)}" data-init-act role="button" tabindex="0" title="open #${esc(String(t.id))} in its own queue - the assistant opens, the row is centred and flashed">
        <div class="as-task-main">
          <div class="as-task-body">
            ${headHtml("")}
            <div class="as-task-facts">${agent}${when}${queueNoWaveChip(t, id, false)}</div>
          </div>
        </div>
      </div>`;
    }
    // ---- the full card: the queue pane's own row --------------------------------------------------
    // THE META ROW IS THE LANDING AND THE CHIPS, NOT THE PROJECT (queue row 1016). `project <name>` used to lead this
    // line, and at a 480px float that one word pushed the budget, the initiative and the pipeline chips onto a second
    // meta line: the audit-shaped row measured 125px against the 110px cap T1.1 and R1.1b settled at 109. The project
    // is already named twice on the card, so the word was the one fact the row could give up - the fold's tree
    // sub-row carries it in the worktree path, and an agent line leads with `project:branch` (queueProjectName still
    // derives it for that line). What stays here is what the state word cannot say: the tree's landing (its PR) and
    // the three chips, which now share one line.
    const meta = [];
    if (t.row?.pr?.number) meta.push(`PR #${String(t.row.pr.number)} ${String(t.row.pr.state || "")}`.trim());
    else if (t.row?.verdict) meta.push(`PR ${String(t.row.verdict)}`);
    const metaText = meta.join(" · ");
    // The second read, folded: the tree (usually a long path), the files, the attempts and the task's own detail.
    const fold = [];
    // WHY THIS ROW IS QUEUED AGAIN, folded (queue row 1002). A run-ended reason used to print as its own note line
    // under the pipeline row, and on the audit-shaped row it cost 16px against the 110px cap that the two-line title
    // and the meta line had already spent. The sentence is not lost: it is the fold's first line, and the summary
    // says `reason` so a reader knows it is in there. A note that carries a press (STALE and its Requeue) or a
    // warning (SKIPPED, OVERLAP ALLOWED) is a control or a refusal and keeps its own line; so does a parked row's
    // `parked -` sentence, because that is the state's own explanation. Only the plain queued reason moves.
    const queuedReason = !t.stale && !t.conflict && !t.laneAllowed && t.state === "queued" && t.reason ? String(t.reason) : "";
    // THE ONE SENTENCE AN ABANDONED ROW OWES (queue row 1780), read from the marker the door writes ({reason, at, by})
    // with the row's own `reason` behind it, which every abandonment write stamps in the same call. A row that carries
    // the state and NO reason has bypassed the door - a hand-written queue file can - and it says that in words instead
    // of drawing a dash with nothing after it: an empty reason would read as "nothing to say", and the reason is the
    // only record such a row has.
    const abandonMarker = t.abandoned && typeof t.abandoned === "object" ? t.abandoned : {};
    const abandonReason = String(abandonMarker.reason || t.reason || "").trim();
    const abandonWho = [
      String(abandonMarker.by || "").trim() ? `by ${String(abandonMarker.by).trim()}` : "",
      String(abandonMarker.at || "").trim() ? `on ${String(abandonMarker.at).trim().slice(0, 10)}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const abandonSaid = `abandoned - ${abandonReason || "the row records no reason, which the door requires"}`;
    const abandonWhy =
      `ABANDONED - a person dropped this work: nothing landed and nothing will. ${
        abandonReason
          ? `The reason recorded with the decision: "${abandonReason}".`
          : "The row carries no reason, and an abandonment without one is a status word rather than a decision - the door refuses to write one, so this row's file bypassed it."
      }${abandonWho ? ` The decision was recorded ${abandonWho}.` : " The row records no author and no date for the decision."} The row is closed and counted apart from done, it is left out of the open-row nudges, and the Queue press puts it back in play.`;
    if (t.worktree) {
      // A TREE THE DISK NO LONGER HAS IS DRAWN AS GONE, never as the path the work is in. `worktreeGone` is the
      // server's own read of the folder (lib/assistant/queue-read.js `decorateTasks treeExists`); this file does not
      // stat anything and does not guess. The path stays in the tooltip - the record of where the work happened is
      // worth keeping - but the line the reader skims says gone.
      if (t.worktreeGone) {
        fold.push(
          `<span class="as-task-tree-gone" title="this task was bound to ${esc(t.worktree)}, and that folder is gone from disk: the panel keeps the path in the row's reason, and never starts work in a tree that is not there">tree ${esc(t.worktree)} <b class="as-gone-chip">gone</b></span>`,
        );
      } else {
        fold.push(`<span title="the worktree this task works in">tree ${esc(t.worktree)}</span>`);
      }
    }
    if (Array.isArray(t.files) && t.files.length)
      fold.push(
        `<span title="the files this task claims - a queued row is skipped only by a row a live job is working">files ${esc(t.files.slice(0, 4).join(", "))}${t.files.length > 4 ? "…" : ""}</span>`,
      );
    if (Number(t.attempts) > 0) fold.push(`<span title="how many times this task has been started">${Number(t.attempts)} attempt${Number(t.attempts) === 1 ? "" : "s"}</span>`);
    if (t.detail) fold.push(`<span class="as-task-detail" title="the detail written when the task was filed">${esc(t.detail)}</span>`);
    // The waiting-on sentence, on its own line, in the row's voice: amber for a stop, red for a refusal. It is a
    // fact, not a description, so it stays printed — with the whole sentence in title= because the line is one line.
    //
    // A STALE ROW CARRIES ITS REPAIR (row 570). Stale is derived, so no repaint can clear it, and the generic Queue
    // glyph does not say it repairs anything; the one press that does the job is drawn here, beside the sentence that
    // explains why it is needed. The title is the server's own `does` when the row carries one, so the button and the
    // digest describe the same write. It stops the click: the body under it is the console opener.
    // THE STATE'S OWN SENTENCE, AND EACH ONE STATES A FACT WITH THE REASON IT HAPPENED. Two words come FIRST, because
    // neither may be answered by another state's sentence (queue row 1780):
    //
    //   unknown    a row whose word this pane cannot place says so in full, quotes the word, and draws nothing else: the
    //              flags under a state nobody can read are not facts this pane can vouch for.
    //   abandoned  the reason the door REQUIRED, on the line, in the red the pane already uses for a refusal. `parked`
    //              prints its reason on this same note line, and abandoned prints its own the same way - with the whole
    //              sentence in title= because the note is one line (public/queue.css). A card that said abandoned
    //              without saying why would be as useless as the one that said queued.
    const note = stateKey === "unknown"
      ? `<div class="as-task-note is-bad" data-as-qunknown="${esc(storedState)}" title="${esc(
          `UNKNOWN STATE - this row's state reads ${storedState ? `"${storedState}"` : "nothing"}, and the queue's door knows six: ${QUEUE_STATES.join(
            ", ",
          )}. This pane draws a word it does not know as UNKNOWN rather than guessing, so nothing here claims the work is waiting, running or closed. Fix the row's state through the queue door and the card draws it.`,
        )}">UNKNOWN STATE - this row reads ${storedState ? `"${esc(storedState)}"` : "no state"}, which this pane does not know: nothing here can say whether the work is waiting, running or closed</div>`
      : abandonedRow
      ? `<div class="as-task-note is-bad" data-as-qabandoned="${esc(abandonReason ? "reason" : "no-reason")}" title="${esc(abandonWhy)}">${esc(abandonSaid)}${
          abandonWho ? ` <span class="as-task-abandoned-by">(${esc(abandonWho)})</span>` : ""
        }</div>`
      : t.capped
      ? `<div class="as-task-note is-stale" data-as-capped="1" title="${esc(`CAPPED - ${t.capped.why || "its run ended at its tool-call cap"}`)}">CAPPED${t.capped.spent ? ` - ${esc(t.capped.spent)}` : ""}${t.capped.todos ? `, ${Number(t.capped.todos.open) || 0} TODO item${Number(t.capped.todos.open) === 1 ? "" : "s"} unfinished` : ""}<button type="button" class="as-qrepair" data-as-qact="continue" data-as-qid="${esc(String(t.id))}" data-as-qown="${esc(id)}" title="${esc(t.capRepair?.does || "cuts a new session in this row's own tree, briefed with the row, the tree, the branch, the last commit, the dirty files and the leftover TODO list, and re-takes the lane")}">${esc(t.capRepair?.label || "Continue in this tree")}</button></div>`
      : t.stale
      ? `<div class="as-task-note is-stale" title="${esc(`STALE - ${t.staleWhy || "its thread has no live run"}`)}">STALE - ${esc(t.staleWhy || "its thread has no live run")}<button type="button" class="as-qrepair" data-as-qact="requeue" data-as-qid="${esc(String(t.id))}" data-as-qown="${esc(id)}" title="${esc(t.staleRepair?.does || "clears the dead run and its STALE label, marks this row queued and starts nothing - press Start or SPAWN it when you want it to run again")}">${esc(t.staleRepair?.label || "Requeue")}</button></div>`
      : t.conflict
        ? `<div class="as-task-note is-bad" title="${esc(`SKIPPED — ${t.skipped || "files in use by a running task"}`)}">SKIPPED — ${esc(t.skipped || "files in use by a running task")}</div>`
        : t.laneAllowed
          ? `<div class="as-task-note" title="${esc(`OVERLAP ALLOWED by ${t.laneAllowed.allow?.by || "someone"} on ${(t.laneAllowed.files || []).join(", ")} (overlaps #${t.laneAllowed.holder?.id})`)}">OVERLAP ALLOWED by ${esc(t.laneAllowed.allow?.by || "someone")} on ${esc((t.laneAllowed.files || []).join(", "))}</div>`
        : t.state === "parked" && t.reason
          ? `<div class="as-task-note" title="${esc(`parked — ${t.reason}`)}">parked — ${esc(t.reason)}</div>`
            : "";
    // THE AGENT ROWS ARE ONE BLOCK ON THE FACTS LINE, not flex siblings on it. `div.as-task-facts` is a wrapping
    // flex row with an 8 px column gap, so two agents joined straight into it laid out SIDE BY SIDE and that gap
    // read as the separator between two agents (the reader photographed exactly that on a card carrying an EXITED
    // thread and a RUNNING one). One child block, a column, gives every agent its own line. No indent of its own:
    // the facts line carries the 18 px, and `.as-task-agents`' 19 px belongs to the Initiatives pane, which is why
    // that container is not the one reused here.
    // WHOSE PROJECT, WHOSE LANDING. Each agent line carries the project and the landed verdict of the tree THAT
    // thread ran in (`agentRows`, decorated server-side from `threadTrees`). When at least one line has that, the
    // task-level meta line steps aside: it names the tree the row points at NOW, and printing it under lines that
    // already say where each agent worked would be the same fact a second time. With no per-agent record - every queue
    // file written before `threadTrees` existed - the meta line draws exactly as before, so nothing is lost.
    const agentRows = Array.isArray(t.agentRows) ? t.agentRows : [];
    const anyWhere = agentRows.some((r) => r && (r.project || r.verdict));
    const agents = list.length
      ? `<div class="as-task-agent-stack">${list.map((th, i) => queueAgentHtml(id, t, th, jobs, agentRows[i] || null)).join("")}</div>`
      : t.notice
        ? `<div class="as-task-agent is-none is-notice" title="a notice, not a job: the panel filed this row because two live trees touch the same work (or because it settled their order), so no agent is recruited and no tree is cut - closing it answers the notice, and its close is counted apart from work that landed">
            <span class="as-agent-mark" aria-hidden="true">•</span>
            <span class="as-task-agent-label">a notice the panel filed, not a run</span>
          </div>`
        : `<div class="as-task-agent is-none" title="nothing has run this task yet - Start marks it running, and the thread it is handed becomes its first agent row">
            <span class="as-agent-mark is-queued" aria-hidden="true">○</span>
            <span class="as-task-agent-label">no agent yet</span>
          </div>`;
    // THE TALLY IS THE META LINE'S FIRST CHIP (queue row 1301). It used to be a row of its own UNDER the session rows
    // it sums (row 1285): `flex: 1 0 100%` inside the facts block, which is why it took a line of its own. The reader's
    // ask is that the total is read FIRST, before the budget and the initiative and pipeline chips, so its position and
    // its colour together say at a glance that this card is expensive. It is still the sum of the figures drawn on the
    // session rows, read from the same job records (public/board/queue-row.js), and it still draws nothing until one
    // session has a priced record - a zero would claim the task cost nothing.
    const tally = queueTaskTally(t, id, jobs, list);
    // What can be pressed depends on where the task is. A transition to the state it is already in is not offered:
    // a button that reports "already queued" is a button that wasted a click. Each press is a GLYPH on the row and the
    // real word lives in title= and aria-label=, so the row stays narrow without becoming a row of unlabelled squares.
    const btn = (act, glyph, word, why) =>
      `<button type="button" class="as-qglyph" data-as-qact="${act}" data-as-qid="${esc(String(t.id))}" data-as-qown="${esc(id)}" title="${esc(`${word} — ${why}`)}" aria-label="${esc(word)}">${glyph}</button>`;
    const acts = [];
    if (t.state !== "running") acts.push(btn("running", "▸", "Start", "mark this task running — the thread it names is what carries it"));
    if (t.state !== "queued") acts.push(btn("queued", t.state === "done" ? "↺" : "⇣", t.state === "done" ? "Requeue" : "Queue", t.state === "done" ? "put it back in the queue — a finished task can be re-queued" : "put it back in the queue"));
    if (t.state !== "parked") acts.push(btn("parked", "‖", "Park", "park it — blocked, waiting on something outside this assistant"));
    if (t.state !== "done") acts.push(btn("done", "✓", "Done", "mark it finished — this is the reader's judgement, not the panel's"));
    // Move is a POPOVER, not a select that is always on the row: the picker is as wide as the assistant names, and it
    // was the one control on the row that could not be a glyph. ➡️ opens the list; a name in it IS the choice (the
    // press carries data-as-qmove-to), Esc or a press outside closes it, and the one open picker is remembered by key
    // so a repaint of the pane does not shut a picker the reader is looking at.
    const others = assistantIds().filter((x) => x !== id);
    const mkey = `${id}:${t.id}`;
    const open = qmoveOpen.has(mkey);
    const move = others.length
      ? `<span class="as-qmove-wrap">
          <button type="button" class="as-qglyph" data-as-qmove-open="${esc(mkey)}" data-as-qown="${esc(id)}" data-as-qid="${esc(String(t.id))}" title="Move — hand this task to another assistant; it leaves this queue, arrives in that one's with an id of its own, and the move is recorded on the task (movedFrom)" aria-label="Move" aria-haspopup="menu" aria-expanded="${open ? "true" : "false"}">→</button>
          <span class="as-qmove-pop" data-as-qmove-pop="${esc(mkey)}" role="menu" aria-label="Move #${esc(String(t.id))} to another assistant"${open ? "" : " hidden"}>${others
            .map((x) =>
              `<button type="button" role="menuitem" class="as-qmove-pick" data-as-qact="reassign" data-as-qid="${esc(String(t.id))}" data-as-qown="${esc(id)}" data-as-qmove-to="${esc(x)}" title="${esc(`Move to ${sessionById(x)?.name || x} — it leaves this queue, arrives in that one's with an id of its own, and the move is recorded on the task (movedFrom)`)}" aria-label="${esc(`Move to ${sessionById(x)?.name || x}`)}">↳ ${esc(sessionById(x)?.name || x)}</button>`,
            )
            .join("")}</span>
        </span>`
      : "";
    // THE DISCLOSURE RIDES THE META LINE (queue row 1002). It used to be a line of its own below the body: 15px the
    // audit-shaped row could not afford once the title took two lines and the meta line took the budget. As the meta
    // line's last item it costs no line while closed; opened, it takes a line of its own so its body reads across the
    // row. The summary still says what is inside - and says `reason` when the queued row's own sentence is in there.
    const foldBits = [];
    if (queuedReason) foldBits.push("reason");
    if (t.worktree || (Array.isArray(t.files) && t.files.length)) foldBits.push("tree · files");
    if (Number(t.attempts) > 0) foldBits.push("attempts");
    if (t.detail) foldBits.push("detail");
    const reasonHtml = queuedReason
      ? `<span class="as-task-reason" title="${esc(`why this row is queued: ${queuedReason}`)}">${esc(queuedReason)}</span>`
      : "";
    // THE FOLD OF A HEAD ROW ASKS (queue row 1615). The head carries no `detail` and none of the tree or run bodies, so a
    // head row's disclosure cannot print what it does not have: it says what is inside, carries `data-as-qload`, and the
    // pane's one capture-phase toggle listener reads that row when it is opened and swaps THIS card for the full one
    // with the fold left open. A row read in full arrives without `summary`, so this branch is the head's alone.
    const needsLoad = t.summary === true;
    const more = needsLoad
      ? `<details class="as-task-more" data-as-qload="1"><summary title="the tree, the files, the attempts and the detail - this row arrived as a summary, so opening this reads its own record">${[...foldBits, "open to load"].join(" · ")}</summary><div class="as-task-more-body"><span class="as-task-detail">opening this reads the row's own record…</span></div></details>`
      : fold.length || queuedReason
        ? `<details class="as-task-more"><summary title="${queuedReason ? "why this row is queued, the tree, the files, the attempts and the detail - folded so the row reads as one line" : "the tree, the files, the attempts and the detail - folded so the row reads as one line"}">${foldBits.join(" · ") || "more"}</summary><div class="as-task-more-body">${reasonHtml}${fold.join(`<span class="as-task-sep">·</span>`)}</div></details>`
        : "";
    // THE META LINE carries every fact the state word cannot say: THE TASK'S PRICE TOTAL FIRST, then the ready wait and
    // its distance behind main, the row it waits on, a hold, a question, the tree's own landing (its PR), the run budget,
    // the task's initiative and its pipeline. The project word left it for the tree sub-row and the agent line (queue row
    // 1016), so the chips now share the one line. The total leads it (row 1301): it is the chip a reader scans for, and
    // its colour is the warning, so it is read before anything else on the line. The disclosure that folds the reason,
    // tree, files, attempts and detail is the card's LAST row instead: a control that opens history reads best after the
    // facts, not between them.
    const metaLine = `<div class="as-task-meta-line">${tally}${queueReadyChip(t)}${queueLaneChip(t)}${queueHoldBadge(t, byId)}${queueQuestionChip(t, alerts)}${
      metaText && !anyWhere ? `<span class="as-task-meta" data-as-qtree title="${esc(metaText)}">${esc(metaText)}</span>` : ""
    }<span class="as-task-chips">${queueBudgetChip(t)}${queueTreeGapChip(t)}${queueNoWaveChip(t, id)}<span class="as-task-inits">${queueInitiativeChips(t, id)}</span><span class="as-task-pipeline">${queuePipelineChip(t, id)}${queueFlowButton(t, id)}</span></span></div>`;
    // Somebody else filed this row (null for the ordinary case), drawn on its own small line below.
    const filedBy = queueFiledBy(t, id);
    return `<div class="as-task${t.state === "done" ? " is-done" : ""}${t.state === "queued" ? " is-draggable" : ""}" data-as-qrow="${esc(String(t.id))}" data-as-qstate="${esc(storedState)}" data-as-qown="${esc(id)}" data-as-qthread="${esc(current)}">
        <div class="as-task-main">
          <div class="as-task-body"${current ? ` data-as-qopen="${esc(current)}"` : ""}>
            ${headHtml(freshChip)}
            ${metaLine}
            <div class="as-task-facts">${agents}</div>
            ${filedBy ? `<div class="as-task-filed" title="who filed this row: the by the write carried, which is not its owner">filed by ${esc(filedBy)}</div>` : ""}
            ${note}
            ${queueReattachNoteHtml(id, t.id)}
            ${more}
          </div>
          <div class="as-task-actions">${acts.join("")}${move}${btn("delete", "✕", "Delete", "delete this task — a removed task leaves no ghost in the digest")}</div>
        </div>
      </div>`;
  }

  // ---- the catalogue the add form's two pickers are drawn from -------------------------------------
  //
  // The pipeline a row is filed onto is the BUNDLE's answer, not the page's, so the form cannot invent one: the
  // catalogue is GET /api/assistant/pipeline-catalogue, the same read the Settings tab and the flow modal make, and the
  // stage list is read off the pipeline it belongs to. One cache for the panel (the bundle is a panel setting, not a
  // per-assistant store) and ONE read, asked for when the form is OPENED rather than on every paint: the pane's paint
  // clock is about the queue file, and a second route read per repaint is the request loop this pane was fixed for
  // once. `at: 0` is "never read", `ok: null` is "nothing to say yet" - neither is an empty catalogue.
  const queueCatalogue = { at: 0, inflight: null, ok: null, code: null, reason: null, pipelines: [] };
  const QUEUE_CATALOGUE_MS = 60_000;

  function loadQueueCatalogue() {
    if (queueCatalogue.inflight) return queueCatalogue.inflight;
    if (queueCatalogue.at && Date.now() - queueCatalogue.at < QUEUE_CATALOGUE_MS) return Promise.resolve(queueCatalogue);
    const read = apiFetch("/api/assistant/pipeline-catalogue")
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        queueCatalogue.ok = d.ok === true;
        queueCatalogue.code = d.code || null;
        queueCatalogue.reason = d.reason || null;
        queueCatalogue.pipelines = Array.isArray(d.pipelines) ? d.pipelines : [];
      })
      .catch((err) => {
        // A refused READ is a state the picker prints, never a silent empty list: an empty select is a claim that the
        // bundle holds no pipelines, and a route that could not be read has said nothing about the bundle at all.
        queueCatalogue.ok = false;
        queueCatalogue.code = "read";
        queueCatalogue.reason = String((err && err.message) || err);
        queueCatalogue.pipelines = [];
      })
      .finally(() => {
        queueCatalogue.at = Date.now();
        queueCatalogue.inflight = null;
        // Filled IN PLACE, not by a repaint: the reader has just opened the form, and a repaint here would close the
        // disclosure they opened and take the caret with it.
        for (const sel of document.querySelectorAll("[data-as-qpipeline]")) fillPipelineSelect(sel);
      });
    queueCatalogue.inflight = read;
    return read;
  }

  // What the pipeline picker offers, as markup and a disabled flag. Three honest states, and the two not-ready ones
  // say which they are: not read yet, refused (the loader's own sentence), and a bundle that really holds none.
  function queuePipelineOffering() {
    const none = `<option value="">none - the assistant decides</option>`;
    if (!queueCatalogue.at) {
      return { html: `<option value="">reading the pipelines…</option>`, disabled: true, note: "the catalogue is read when this form opens" };
    }
    if (queueCatalogue.ok !== true) {
      const why = queueCatalogue.reason || "the panel has no pipeline catalogue to offer";
      return { html: `<option value="">no pipeline catalogue - ${esc(why)}</option>`, disabled: true, note: why };
    }
    if (!queueCatalogue.pipelines.length) {
      return { html: `<option value="">the bundle holds no pipelines</option>`, disabled: true, note: "the bundle holds no pipelines" };
    }
    const held = (p) => Number(p.stageCount) || (Array.isArray(p.stages) ? p.stages.length : 0);
    return {
      html: `${none}${queueCatalogue.pipelines.map((p) => `<option value="${esc(p.id)}">${esc(p.title || p.id)} - ${held(p)} stage${held(p) === 1 ? "" : "s"}</option>`).join("")}`,
      disabled: false,
      note: "optional: file the row straight onto a pipeline stage - the filing and the stage are one act, one write, one stamp",
    };
  }

  // The stage map the pipeline picker carries: pipeline id -> its stages IN ORDER. It rides on the select as an
  // attribute so the change handler can fill the stage picker without a second read or a map the page keeps somewhere
  // else - the pair the form posts is then always one the bundle draws.
  function queueStageMap() {
    const map = {};
    for (const p of queueCatalogue.pipelines || []) map[p.id] = (Array.isArray(p.stages) ? p.stages : []).map((s) => ({ id: s.id, title: s.title, position: s.position }));
    return map;
  }

  // Rebuild one stage picker from the pipeline the reader just chose. Choosing "none" (or a disabled picker) leaves the
  // stage picker with its placeholder and disabled: a stage with no pipeline names nothing, and the route refuses it.
  function fillQueueStages(pipeSel) {
    if (!pipeSel) return;
    const stageSel = document.getElementById(String(pipeSel.dataset.asQstageTarget || ""));
    if (!stageSel) return;
    let map = {};
    try {
      map = JSON.parse(pipeSel.dataset.asQstages || "{}") || {};
    } catch {
      map = {};
    }
    const pipeline = String(pipeSel.value || "").trim();
    const stages = pipeline && Array.isArray(map[pipeline]) ? map[pipeline] : [];
    stageSel.innerHTML = pipeline
      ? `<option value="">choose a stage</option>${stages.map((s) => `<option value="${esc(s.id)}">${esc(s.id)} - ${esc(s.title || "")}</option>`).join("")}`
      : `<option value="">pick a pipeline first</option>`;
    stageSel.disabled = !pipeline || !stages.length;
  }

  // Refill a pipeline picker IN PLACE: only innerHTML and the disabled flag change, so the disclosure the reader
  // opened, the title they typed and the caret stay exactly where they were.
  function fillPipelineSelect(sel) {
    if (!sel) return;
    const offering = queuePipelineOffering();
    sel.innerHTML = offering.html;
    sel.disabled = offering.disabled;
    sel.title = offering.note;
    const stageSel = document.getElementById(String(sel.dataset.asQstageTarget || ""));
    if (stageSel) {
      stageSel.innerHTML = `<option value="">pick a pipeline first</option>`;
      stageSel.disabled = true;
    }
  }

  // The add form's two pickers, as one line: the pipeline first, then the stage OF that pipeline. They are drawn from
  // the catalogue above (empty and disabled until the form is opened, which is what reads it), and the stage select
  // starts with no options of its own: `fillQueueStages` fills it the moment a pipeline is chosen, so a pair the
  // bundle does not hold cannot be assembled in the form at all - and the route refuses one a script sends anyway.
  function queuePickerHtml(n, id) {
    const offering = queuePipelineOffering();
    const map = queueStageMap();
    return `<div class="as-line"><label class="as-grow" title="${esc(offering.note)}">pipeline
      <select id="as-qpipeline-${esc(n)}" class="as-grow" data-as-qpipeline="${esc(id)}" data-as-qstage-target="as-qstage-${esc(n)}" data-as-qstages="${esc(JSON.stringify(map))}"${offering.disabled ? " disabled" : ""}>${offering.html}</select>
    </label>
    <label title="the stage of that pipeline this row starts on - a stage the pipeline does not hold is refused">stage
      <select id="as-qstage-${esc(n)}" class="as-grow" disabled><option value="">pick a pipeline first</option></select>
    </label></div>`;
  }

  // What the pane is showing, as one of four words rather than a read through the cache scattered over the painter.
  // The ORDER is the rule: an error is said before an empty queue, and a store that was never created says so
  // instead of reading as "carrying nothing" — `found: false` is the server's answer for a queue.json that is not
  // there, and `view.error` is the one that is there and could not be parsed.
  function queuePaneState(cached) {
    const error = cached?.error || cached?.view?.error || "";
    if (error) return { kind: "error", message: String(error) };
    if (!cached?.view) return cached?.loading ? { kind: "loading" } : { kind: "idle" };
    if (cached.view.found === false) return { kind: "missing" };
    return { kind: "ready" };
  }

  // ---- the first fill's slice (queue row 1429) -------------------------------------------------------
  //
  // A Queue tab switch used to build every card and let the click's own frame lay the whole list out, so the click paid
  // for the list. The fill now draws the pane's chrome and the cards that fill the pane, then appends the rest from a
  // task that runs AFTER that frame's paint: requestAnimationFrame, then setTimeout. The rAF callback alone is not
  // enough, and that is the trap row 1399 hit - it runs BEFORE the frame's paint, so a list appended there is still
  // laid out inside the click.
  //
  // WHY THE FIRST SLICE STAYS IN THE CLICK. Deferring the whole list answers the press with an EMPTY pane for a frame,
  // which is the trade this row forbids: a slow click must not become a blank one. The first cards are what the reader
  // sees the press do; the rest arrive in the next frames, in the same order, in chunks small enough that no one
  // frame pays for the whole list.
  const QUEUE_FIRST_SLICE = 10;
  const QUEUE_FILL_CHUNK = 16;
  // Which fill owns each pane. A repaint replaces the owner, and a chunk that outlived its fill would append a second
  // copy of the list under the one the repaint drew.
  const queueFillOwner = new WeakMap();
  let queueFillSeq = 0;
  // rAF first, then a task: the animation frame's callback runs before that frame's paint, and the timeout it schedules
  // runs after it. That pair is the whole point of this helper - see the paragraph above.
  const afterPaint = (fn) => requestAnimationFrame(() => setTimeout(fn, 0));

  // The one line a pane with nothing (or nothing readable) to list draws. Its own function so all four cases can be
  // driven without a DOM, and so a pane that has rows AND an error still says the error above them.
  function queueStateHtml(pane, { id, n, view, rows }) {
    const at = `id="as-qstate-${esc(n)}"`;
    if (pane.kind === "error") {
      return `<div class="as-task-note is-bad" ${at}>could not read its queue — ${esc(pane.message)} <button type="button" data-as-qact="reload" data-as-qown="${esc(id)}">Retry</button></div>`;
    }
    if (pane.kind === "missing") {
      return `<div class="as-help" ${at}>no queue yet — <b>Add task</b> creates it${view?.file ? ` at <code>${esc(view.file)}</code>` : ""}</div>`;
    }
    if (pane.kind === "loading") return `<div class="as-help" ${at}>reading its queue…</div>`;
    if (pane.kind === "idle") return `<div class="as-help" ${at}>not read yet</div>`;
    return rows.length ? "" : `<div class="as-help" ${at}>(empty — this assistant is carrying nothing)</div>`;
  }

  // The one control under the list. It appends the next slice of the FINISHED tasks the window is still hiding, and it
  // RETIRES at the end of the list: with nothing hidden there is no control to draw, not a disabled button that costs a
  // line forever. Every open row is drawn ABOVE it, so what this hides is history - and the note leads with "showing N
  // of M" because a list that hides a row without saying so is exactly how this tab came to read as one agent working
  // while five were running. The count after the dash is what the label does not spell out when fewer than 50 are left.
  function queueMoreHtml(id, hidden, drawn = 0, total = 0, page = QUEUE_MORE, older = null) {
    const left = Number(hidden) || 0;
    const rec = older && typeof older === "object" ? older : null;
    // A PAGE IN FLIGHT AND A PAGE THAT FAILED both say so on this line: the control must not look inert while it is
    // reading, and a refused read must be visible rather than silently drawing the list the pane already had.
    const loading = rec && rec.loading ? '<span class="as-qmore-note" data-as-qmore-loading="1">reading the next page…</span>' : "";
    const failed = rec && rec.error ? `<span class="as-qmore-note is-bad" data-as-qmore-error="1">the next page could not be read - ${esc(rec.error)}</span>` : "";
    if (left <= 0) {
      // THE END OF THE ARCHIVE SAYS SO (queue row 1616). A control that merely disappears leaves the reader guessing
      // whether the list ended or the pane stopped; a reader who has paged to the bottom is told this is the bottom.
      if (!rec || !(Number(rec.pages) > 0)) return "";
      return `<div class="as-qmore" data-as-qmore-end="1"><span class="as-qmore-note">every finished task is shown</span>${failed}</div>`;
    }
    const step = Number(page) > 0 ? Number(page) : QUEUE_MORE;
    const more = Math.min(step, left);
    return `<div class="as-qmore"><button type="button" class="as-qmore-btn" data-as-qact="more" data-as-qown="${esc(id)}" title="append the next ${more} older task${more === 1 ? "" : "s"} - the list opens at the newest ${QUEUE_FIRST} FINISHED tasks (every queued, running and parked row is always drawn), and this control goes away when every task is shown">Load ${more} more</button><span class="as-qmore-note">showing ${Number(drawn) || 0} of ${Number(total) || 0} - ${left} older task${left === 1 ? "" : "s"} not shown</span>${loading}${failed}</div>`;
  }
  function renderAssistantQueue(id = activeSessionId(), force = false) {
    const host = hostFor(id, "queue");
    if (!host || !state.assistant) return;
    // A card is being dragged: rebuilding the pane now would take the node out from under the pointer and end the
    // gesture mid-air. The drag's own drop repaints from the answer, so skipping a paint here costs nothing.
    if (dragLive()) return;
    if (!force && typingInside(`#${paneIdFor(id, "queue")}`)) return;
    const rec = sessionById(id);
    // Ask for a read BEFORE the paint when the cache is missing or old: the paint then says it is reading instead of
    // "not read yet" for a frame, and the answer repaints it WITHOUT forcing another read (see loadQueue's .finally).
    const before = queueCache.get(id);
    // WHAT MAKES A QUEUE "OLD" IS THE FILE, NOT A CLOCK. This pane is repainted by every board frame - a row event, an
    // assistant event, the page's own 30 s anti-entropy read - and a read per paint is the request loop this pane was
    // fixed for once. The panel puts the queue file's mtime+size stamp on the assistant row (lib/assistant.js
    // `assistantList`), so a queue that MOVED gets exactly one read and an unchanged one gets none: the reader's defect
    // was a page whose rows went running while the pane kept a view up to twenty seconds old. The twenty-second clock
    // stays as the fallback for a payload that names no stamp (an older server, a queue file that is not there).
    const stamp = queueStampOf(id);
    const isIndex = before?.view?.index === true && !before?.error;
    const moved = Boolean(stamp) && String(before?.view?.stamp || "") !== stamp;
    // THE FLOOR ON A MOVED STAMP (queue row 1615): see QUEUE_MOVED_GUARD_MS in public/board/queue-row.js. The answer's own
    // repaint must never start the next read of the same disagreement, and the head's frame/backstop read is what carries
    // freshness now. Everything else this gate had - a first read, a press, the twenty-second clock - is unchanged.
    const due = Date.now() - Number(before?.at || 0);
    if (force || !before || isIndex || (moved && due > QUEUE_MOVED_GUARD_MS) || due > 20_000) void loadQueue(id);
    // The agents' statuses come from their own route, and a paint asks for it at most every few seconds: the pane is
    // repainted by the board poll, so a read per paint would be the request loop the queue pane was fixed for once.
    if (!queueJobs.at || Date.now() - queueJobs.at > 5_000) void loadQueueJobs();
    const cached = queueCache.get(id);
    const view = cached?.view;
    // A READ IS OUT AND THE LIST ON SCREEN IS THE LAST ONE (queue row 1174). Painting from the cache is what makes a tab
    // switch instant, and it is kept - but a stale list drawn with no word on it is a screen that lies by silence: the
    // reader's report was exactly that, old rows for ten to fifteen seconds with nothing saying so. While a read is in
    // flight over a list that is already drawn, the head says `refreshing`, and the mark goes with loadQueue's own
    // repaint when the answer lands. A pane with NOTHING cached says it is reading in its body (queueStateHtml), so this
    // mark is only ever about rows that are on screen and out of date.
    const refreshing = Boolean(view && cached?.loading);
    const pane = queuePaneState(cached);
    const n = String(id).replace(/^assistant-/, "");
    const counts = view?.counts || {};
    // THE COUNTER SAYS BOTH KINDS (queue row 1387): work that landed, and notices that were answered. The notices
    // segment is absent when the queue files none, so an ordinary pane's line is unchanged.
    const noticesClosed = counts.notice ? ` · ${counts.notice} notice${counts.notice === 1 ? "" : "s"} closed` : "";
    // AND THE SIXTH CLOSE, SAID BY NAME (queue row 1780): a row a person ABANDONED is counted apart from done in the
    // store (lib/assistant/queue-read.js queueCounts), so a pane that drew the dropped row and counted only the landed
    // ones left its reader with a card the counts could not account for. Absent when the queue files none, exactly like
    // the notices segment, so an ordinary pane's line is unchanged.
    const abandonedClosed = counts.abandoned ? ` · ${counts.abandoned} abandoned` : "";
    const head = view
      ? `${counts.queued || 0} queued · ${counts.running || 0} running${counts.ready ? `, ${counts.ready} ready` : ""}${counts.stale ? `, ${counts.stale} stale` : ""}${counts.capped ? `, ${counts.capped} capped` : ""} · ${counts.parked || 0} parked · ${counts.done || 0} done${abandonedClosed}${noticesClosed}`
      : cached?.loading
        ? "loading…"
        : "not loaded yet";
    const rows = Array.isArray(view?.tasks) ? view.tasks : [];
    // THE WINDOW IS THE SERVER'S, WHEN THE VIEW IS A HEAD (queue row 1615). A head already carries exactly the page the
    // reader asked for - every open row plus the newest `head` finished ones - so cutting it again here would hide rows
    // the read had paid for. The one control under the list still counts what the STORE holds against what is drawn, so
    // "showing N of M" stays honest over a page, and its press asks the ARCHIVE for the next page (queue row 1616),
    // which is appended under these rows.
    const headView = queueIsHead(view);
    const older = queueOlderOf(id);
    // A HEAD READ REPLACES ITS OWN PAGE, so a row it used to carry can fall off its tail between two reads: the newest
    // 30 finished rows move up when a row above them settles. A row the pane has ALREADY DRAWN is never dropped by that
    // - it moves into the appended rows, where the list only ever grows - which is what closes the one seam the route
    // cannot see: the boundary between the head's page and the first page under it. (The other half of that seam is the
    // page read itself, which asks for ids strictly under its cursor, so no page ever sends a row twice.)
    if (headView && older.drawn.length) {
      const now = new Set(rows.map((t) => String(t && t.id)));
      for (const row of older.drawn) {
        const key = String(row && row.id);
        if (!key || now.has(key) || older.rows.some((t) => String(t && t.id) === key)) continue;
        older.rows.push(row);
      }
    }
    if (headView) older.drawn = rows.slice();
    const merged = headView ? queueOlderMerged(id, view, rows) : rows;
    const sorted = queueSorted(merged);
    const byId = new Map(sorted.map((t) => [Number(t.id), t]));
    // THE ORDER IS THE PANE'S, HEAD OR NOT: every open row first, then the finished ones NEWEST first - the order the
    // full view has always drawn and the order an appended page belongs UNDER. Drawing a head in the view's own order
    // instead put the page's OLDEST row at the top of the finished block, which is not a list a page can be appended to.
    const visible = headView ? queueWindowRows(sorted, sorted.length) : queueWindowRows(sorted, queueWindowOf(id));
    const finishedDrawn = visible.filter((t) => t && t.state === "done").length;
    const hidden = headView
      ? Math.max(0, (Number(counts.done) || 0) + (Number(counts.notice) || 0) - finishedDrawn)
      : sorted.length - visible.length;
    // WHAT ARRIVED SINCE THIS PANE WAS LAST PAINTED: computed against the record the last paint left, before this one
    // replaces it. A row already drawn is never new, and neither is an old row that came into view because the page grew.
    const fresh = new Set();
    for (const t of visible) if (queueNewSincePaint(id, t)) fresh.add(String(t.id));
    queueMarkSeen(id, sorted);
    // A PRESS BUYS ONE PAGE, AND NOTHING ELSE DOES (queue row 1616). `queuePagesWanted` moves only when the pane's own
    // window moves - which only a press does - so a repaint from a jobs frame or from the 4 s backstop buys nothing.
    // `attempts` (not `pages`) is what the window is compared against, so a page that answered nothing and a page that
    // could not be read are both already bought: the next paint does not retry either. `more === false` is the archive
    // itself saying there is nothing under it.
    if (headView) {
      const wanted = queuePagesWanted(id);
      if (wanted > older.attempts && !older.loading && older.more !== false && queueOlderCursor(id, view)) void loadQueueOlder(id);
    }
    // A FIRST FILL IS A PANE WITH NO CARD ON SCREEN: the reader's first Queue switch, or the first paint after an error
    // that left the pane empty. A REPAINT over a list already drawn keeps the synchronous path it has always had, so
    // the pane a board tick redraws is drawn whole and nothing here changes what a repaint costs.
    //
    // A pane that is not a DOM node is a unit test's stub, and a runtime with no frame clock is not a browser: both take
    // the synchronous path, which is the only one they can observe.
    const canSlice =
      typeof host.querySelectorAll === "function" &&
      typeof host.querySelector === "function" &&
      typeof document !== "undefined" &&
      typeof requestAnimationFrame === "function";
    const firstFill = canSlice && host.querySelectorAll(".as-task").length === 0 && visible.length > QUEUE_FIRST_SLICE;
    const drawnNow = firstFill ? QUEUE_FIRST_SLICE : visible.length;
    // The fill that owns this paint: scheduling one replaces the owner, so a chunk still waiting from an earlier paint
    // finds itself superseded and stops instead of appending under the new list.
    const fillOwner = { seq: ++queueFillSeq };
    queueFillOwner.set(host, fillOwner);
    // ONE SET OF NEW IDS, and the kits below carry it as it is: `fresh` is a Set of row ids, so the card asks `kit.fresh`
    // whether its own id is in it. It travels on the same object the painter always passed, which is why neither fill's
    // call to taskCardHtml changes shape (a pin in test/initiative-tasks.test.js reads those two lines as text).
    const cardOpts = { own: id, jobs: queueJobs.byThread, byId, alerts: state.assistant?.alerts || [], fresh };
    const cardHtml = (t) => taskCardHtml(t, "full", cardOpts);
    const dropNote = queueDropNotes.get(id) || "";
    // THE READER'S PLACE, KEPT ACROSS THE REPAINT (queue row 1615). A queue is a working list: a row that settles to done
    // moves from the open bucket to the finished one below, and a row that arrives is inserted where it belongs. Either
    // moves everything under it, and a pane that repaints on a frame would then take the reader's view with it. So the
    // row at the top of the viewport is remembered by ID with its offset, and after the paint the scroll is corrected by
    // the difference - the same row stays where it was, whatever moved above or below it.
    const anchor = queueAnchorTake(host);
    host.innerHTML = `
      <div class="as-group as-qpane">
        <h4>Its task queue — ${esc(rec?.name || "this assistant")}'s own</h4>
        <div class="as-qline">
          <b class="as-qcounts"${view?.file ? ` title="${esc(view.file)}"` : ""}>${esc(head)}</b>
          ${refreshing ? `<span class="as-qrefresh" data-as-qrefreshing="1" title="these rows are the last read of this queue, and a fresh read is in flight: the counts and the rows above are as of ${new Date(Number(cached?.at) || Date.now()).toLocaleTimeString()}, and they are replaced when the answer lands">refreshing…</span>` : ""}
          <button type="button" class="as-qquiet" data-as-qact="reload" data-as-qown="${esc(id)}" title="read this assistant's queue file again">Refresh</button>
          <button type="button" class="as-qquiet" data-as-qact="pipeline" data-as-qown="${esc(id)}" title="open Settings on its Pipeline tab — the catalogue every task's pipeline is drawn from">Pipeline settings</button>
        </div>
        ${queueWaveSuggestHtml(id)}
        <details class="as-qhelp">
          <summary title="what this pane draws, how work gets into it, and how the order works">what this pane is</summary>
          <div class="as-help">
            <p class="as-qlead">the work this assistant is carrying - queued, running, ready (pushed, PR open and mergeable), parked, done - and how it gets in and out.</p>
            <dl class="as-qfacts">
              <div><dt>Add task</dt><dd>files work into THIS assistant's queue, the one this page belongs to, so a task cannot be created into a queue nobody is watching.</dd></div>
              <div><dt>Move</dt><dd>the control on an existing row: the task leaves this queue, arrives in that assistant's with an id of its own, recorded as <code>movedFrom</code>.</dd></div>
              <div><dt>Order</dt><dd>drag a queued card - the order is written to the file and survives the next read; running, ready, parked and done keep their own sections, and a card with a <code>held by #N</code> badge cannot go above that row.</dd></div>
              <div><dt>Waiting and STALE</dt><dd>a queued row is skipped only by a row a live job is working; a restored run reads <code>unknown</code> until the gateway answers, and holds nothing; a running task whose thread has no live run reads STALE, not phantom progress.</dd></div>
              <div><dt>Where it lives</dt><dd><code>state/assistants/${esc(id)}/queue.json</code> beside the charter, read on every wake before the board; the digest names each task's state, thread, worktree, PR and why it is not going (LIVE, STALE or PARKED).</dd></div>
            </dl>
          </div>
        </details>
        <details class="as-qadd">
          <summary title="file a task into this assistant's own queue — one press opens the form">+ Add task</summary>
          <div class="as-line"><label class="as-grow" title="what has to happen — one line is enough">title <input type="text" id="as-qtitle-${esc(n)}" class="as-grow" spellcheck="false" maxlength="200" placeholder="e.g. land the queue sub-tab's PR"></label></div>
          <div class="as-line"><label class="as-grow" title="optional: the detail an assistant needs to do it without asking">detail <input type="text" id="as-qdetail-${esc(n)}" class="as-grow" spellcheck="false" maxlength="400" placeholder="optional"></label></div>
          <div class="as-line"><label title="optional: the run's wall-clock budget in seconds - the SPAWN that carries this row sends it as run_budget, and the reap judges the run's age by it; blank takes the panel's default">budget s <input type="text" id="as-qbudget-${esc(n)}" inputmode="numeric" spellcheck="false" maxlength="7" placeholder="1800 default"></label></div>
          <div class="as-line"><label class="as-grow" title="optional: the wave this row joins AS IT IS FILED - the same id the row's edit door takes (a row's wave chip prints it); an id the panel's wave store does not hold is refused by name and nothing is created, so a filed row is never outside the wave it names">wave <input type="text" id="as-qwave-${esc(n)}" class="as-grow" spellcheck="false" maxlength="120" placeholder="optional - wave id"></label></div>
          <div class="as-line"><label title="optional: comma-separated paths this task will touch - a queued row is skipped only by a row a live job is working">files <input type="text" id="as-qfiles-${esc(n)}" spellcheck="false" maxlength="300" placeholder="lib/assistant/queue.js, public/assistant.js"></label>
            <button type="button" class="primary" data-as-qact="add" data-as-qown="${esc(id)}" title="add this task to ${esc(rec?.name || "this assistant")}'s own queue">Add task</button>
            <span class="as-err" id="as-qerr-${esc(n)}">${cached?.error ? esc(cached.error) : ""}</span>
          </div>
          ${queuePickerHtml(n, id)}
        </details>
        ${queueStateHtml(pane, { id, n, view, rows: sorted })}
        ${dropNote ? `<div class="as-qdrop" data-as-qdrop="${esc(id)}" role="status">${esc(dropNote)}</div>` : ""}
        ${visible.slice(0, drawnNow).map(cardHtml).join("")}
        ${queueMoreHtml(id, hidden, visible.length, headView ? Number(counts.total) || sorted.length : sorted.length, headView ? QUEUE_HEAD_PAGE : QUEUE_MORE, headView ? older : null)}
      </div>`;
    // THE ANCHOR IS PAID HERE, in this same synchronous task: the browser has not painted the new list yet, so moving the
    // scroll now is not something the reader sees happen.
    queueAnchorRestore(host, anchor);
    // The rest of the list, after this frame has painted. Nothing is appended when the first fill drew every card.
    if (drawnNow < visible.length) scheduleQueueFill(host, fillOwner, visible, drawnNow, cardOpts);
  }

  // ---- the reader's place across a repaint (queue row 1615) -----------------------------------------
  //
  // `queueAnchorTake` records the row at the top of the viewport - its id and how far its top sits below the scroller's
  // own top - and `queueAnchorRestore` puts that row back at the same offset after the pane is rebuilt. Both talk to the
  // pane's OWN scroller (public/board/queue-drag.js `queueScrollerOf`, the one the drag gesture scrolls) so the anchor is
  // the node the reader is actually looking through and not a guess; a pane with no scroller, at the top of the list, or
  // with a top row that is gone from the new list, is left exactly where it is.
  //
  // WHICH NAME THE SCROLLER COMES FROM depends on who is running this code, and both are the SAME function: in the page,
  // the drag cut's factory (public/board/queue-drag.js) hands it in as `later.queueScrollerOf`; in a test that slices the
  // three cuts into one body, the function itself is declared in that text. `typeof` on a name that is not in scope is
  // the one test that cannot throw, so the order is decided at each call.
  function queueScrollerForAnchor(host) {
    // A runtime with no layout - a stub page in a test, a node process - has no scroller to hold, and asking one for its
    // overflow style throws: the anchor is a nicety and must never be the thing that fails a paint.
    try {
      if (typeof queueScrollerOf === "function") return queueScrollerOf(host);
      return later.queueScrollerOf(host);
    } catch {
      return null;
    }
  }
  function queueAnchorTake(host) {
    const scroller = queueScrollerForAnchor(host);
    if (!scroller || !(Number(scroller.scrollTop) > 0)) return null;
    const rows = host.querySelectorAll?.(".as-task[data-as-qrow]");
    if (!rows || !rows.length) return null;
    const base = Number(scroller.getBoundingClientRect?.().top) || 0;
    for (const el of rows) {
      const top = Number(el.getBoundingClientRect?.().top) || 0;
      const offset = top - base;
      // The first row whose bottom is still below the scroller's top: the one the reader's eye starts on.
      const height = Number(el.getBoundingClientRect?.().height) || 0;
      if (offset + height > 0) return { id: String(el.dataset.asQrow || ""), offset, at: Number(scroller.scrollTop) || 0 };
    }
    return null;
  }
  function queueAnchorRestore(host, anchor) {
    if (!anchor || !anchor.id || !/^\d+$/.test(anchor.id)) return;
    const scroller = queueScrollerForAnchor(host);
    if (!scroller) return;
    const el = host.querySelector?.(`.as-task[data-as-qrow="${anchor.id}"]`);
    // A row that is gone took its place with it, and scrolling by a difference nobody can measure would be a jump.
    if (!el) return;
    const base = Number(scroller.getBoundingClientRect?.().top) || 0;
    const offset = (Number(el.getBoundingClientRect?.().top) || 0) - base;
    const delta = offset - anchor.offset;
    if (Math.abs(delta) < 1) return;
    const max = Math.max(0, (Number(scroller.scrollHeight) || 0) - (Number(scroller.clientHeight) || 0));
    scroller.scrollTop = Math.max(0, Math.min(max, (Number(scroller.scrollTop) || 0) + delta));
  }

  // The deferred half of a first fill: chunks in the list's own order, each placed before the one control under the
  // list, each scheduled after the previous frame's paint. A chunk that finds its fill superseded, its pane replaced or
  // its control gone stops rather than appending to a pane another paint owns.
  function scheduleQueueFill(host, owner, rows, from, opts) {
    let at = from;
    const alive = () => queueFillOwner.get(host) === owner && host.isConnected;
    const chunk = () => {
      if (!alive()) return;
      const pane = host.querySelector(".as-qpane");
      if (!pane) return;
      const end = Math.min(rows.length, at + QUEUE_FILL_CHUNK);
      const tpl = document.createElement("template");
      tpl.innerHTML = rows.slice(at, end).map((t) => taskCardHtml(t, "full", opts)).join("");
      // The same order the synchronous fill would have drawn: every deferred card lands above the "Load N more"
      // control, never after it.
      pane.insertBefore(tpl.content, pane.querySelector(":scope > .as-qmore"));
      at = end;
      if (at < rows.length) afterPaint(chunk);
    };
    afterPaint(chunk);
  }

  // ---- the card SHAPE's first layout, paid once off-screen (queue row 1444) ---------------------------
  //
  // WHAT THIS IS FOR. Row 1443 measured the reader's first Queue switch at 50.5 ms on the landed slice, and 40.5 of
  // those milliseconds were LAYOUT inside the click: 80% of the press. The second switch - the same 64 cards, a pane
  // that already holds them - is 14.7 ms of layout. The slice made the first fill draw 10 cards instead of 64 and
  // still paid 40.5 ms; the difference between the two presses is Blink's first-time work for this SHAPE (the card's
  // first style resolution, its first layout objects, its first line boxes), and it is paid once per page load
  // because nothing has ever laid a card out before the reader opens the tab.
  //
  // SO THE PAGE PAYS IT EARLIER. One card, built from the pane's OWN markup (taskCardHtml in full mode, so the
  // warm-up walks the same nodes the click will) into a box of the card's own width, laid out by one forced read and
  // thrown away in the same task. The box is `position: fixed` far off screen and `visibility: hidden` - NOT
  // display:none, because a display:none subtree is never laid out and would warm nothing - with `aria-hidden="true"`
  // and `pointer-events: none`, so nothing on the board moves, nothing is visible, focusable or clickable, and the
  // page scrolls exactly as it did.
  //
  // WHEN. After the page has painted, at an idle moment (requestIdleCallback, with the 3 s timeout row 1399's detail
  // warm-up uses; a timeout where the browser has no idle callback). One attempt per page load: a warm-up that finds
  // nothing to measure or throws is a SKIPPED warm-up, and the click then costs what it cost before this row - never a
  // retry loop and never a broken page.
  //
  // THE WIDTH IS THE CARD'S OWN BOX. The rail is `hidden` until the reader opens it (public/index.html, assistant.js
  // toggleAssistant), and a hidden subtree has no width, so a page whose rail is closed when the idle callback runs
  // waits for the rail's first size - one ResizeObserver on #assistant, disconnected the moment the warm-up lands -
  // and warms then. That is still before the queue press, which needs the rail open too. The width is `.as-body`'s
  // content box less `.as-subpane`'s two 8 px paddings: the `.as-qpane` group the pane paints fills exactly that box,
  // so the warm card's box is the same width as a real one and its text breaks at the same place.
  //
  // WHAT IT MUST NOT TOUCH. The slice order, the chunk cadence and the settle behaviour are untouched: this builds
  // one node in a box of its own, and the pane's first-fill check (`host.querySelectorAll(".as-task")`) never sees it.
  const QUEUE_WARM_TASK = {
    id: 0,
    title: "one card laid out off-screen so the first Queue switch does not pay the shape's first layout",
    state: "parked",
    at: Date.now() - 90 * 60 * 1000,
    reason: "warmed: this card's shape was laid out once off-screen before the tab was opened",
    files: ["public/board/queue-detail.js", "public/app.js"],
    detail: "one card, one width, one layout, then thrown away",
    threads: ["warmup"],
    attempts: 1,
  };
  let queueCardWarmed = false;
  let queueCardWarmScheduled = false;
  let queueCardWarmObserver = null;

  // The card's own content width, in the pane's own box: see the paragraph above. 0 is "the rail has no box yet".
  function queueCardWarmWidth() {
    const rail = document.getElementById("assistant");
    if (!rail || rail.hidden) return 0;
    const body = rail.querySelector(".as-body");
    const w = body && Number(body.clientWidth) > 0 ? Number(body.clientWidth) - 16 : 0;
    return w > 32 ? w : 0;
  }

  function scheduleQueueCardWarmup() {
    if (queueCardWarmed || queueCardWarmScheduled) return;
    queueCardWarmScheduled = true;
    const run = () => {
      queueCardWarmScheduled = false;
      warmQueueCardLayout();
    };
    // rAF first, then idle: the idle callback alone can fire before the page's first paint on a fast load, and the
    // point is that this work lands AFTER what the reader is waiting for, never inside it.
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 0);
  }

  function warmQueueCardLayout() {
    if (queueCardWarmed) return;
    const idle = (fn) => {
      if (typeof requestIdleCallback === "function") requestIdleCallback(fn, { timeout: 3000 });
      else setTimeout(fn, 300);
    };
    const width = queueCardWarmWidth();
    if (!width) {
      // The rail is closed: nothing has a box to measure. Warm on the first size it gets, once.
      if (queueCardWarmObserver || typeof ResizeObserver !== "function") return;
      const rail = document.getElementById("assistant");
      if (!rail) return;
      queueCardWarmObserver = new ResizeObserver(() => {
        if (!queueCardWarmWidth()) return;
        queueCardWarmObserver?.disconnect();
        queueCardWarmObserver = null;
        scheduleQueueCardWarmup();
      });
      queueCardWarmObserver.observe(rail);
      return;
    }
    // One attempt, then done - whatever the outcome. The measured cost of a skipped warm-up is the click as it was
    // before this row, which is a cheaper failure than a page that retries layout work it cannot do.
    queueCardWarmed = true;
    idle(() => {
      let host = null;
      try {
        const own = activeSessionId();
        host = document.createElement("div");
        host.setAttribute("aria-hidden", "true");
        host.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;pointer-events:none;visibility:hidden`;
        host.innerHTML = `<div class="as-group as-qpane">${taskCardHtml(QUEUE_WARM_TASK, "full", {
          own: isAssistant(own) ? own : "",
          jobs: null,
          byId: new Map(),
          alerts: [],
        })}</div>`;
        document.body.appendChild(host);
        // The layout the first Queue switch would otherwise have paid inside the press. Nothing reads it: the value
        // is asked for so the engine lays the box out, then the box goes away in this same task.
        void host.offsetHeight;
      } catch {
        /* a warm-up that cannot run changes nothing: the click costs what it cost before this row */
      } finally {
        host?.remove();
      }
    });
  }

  // ---- THE PANE'S READ: the warm head, the one row, and the two things that drive them (queue row 1615) ----------
  //
  // WHAT THE PANE READS. `loadQueue` asks for the WARM HEAD (`&head=<n>`, n = the pane's own page of finished rows),
  // never the whole store: the answer is the open rows plus that page, in the fields a card draws, with the server's
  // own counts - and no copy of the assistant's state, which the board's frames carry. A cold pane paints from it at
  // once; the full read is still what a WRITE answers with, and that answer is drawn exactly as it always was.
  //
  // WHAT DRIVES IT. Three things, and none of them is a new interval:
  //   1. the jobs frame the panel already emits - debounced, one read per burst;
  //   2. a 4 s backstop that is a TIMEOUT CHAIN, not an interval, so the page's timer inventory does not grow, and
  //      `document.hidden` is checked before it reads;
  //   3. the press and the write paths, which are the pane's own.
  // A backstop read that answers the view the pane already has repaints NOTHING: the stamp, the counts and every row's
  // id:state are the picture, and re-drawing the same picture every four seconds would close the disclosure a reader
  // has open and drop their selection. A jobs frame is never gated that way - a frame means something moved.
  const QUEUE_HEAD_FRAME_MS = 250; // the debounce on a burst of job frames (a run starting, a tree landing)
  const QUEUE_HEAD_BACKSTOP_MS = 4000; // the backstop's period, while the queue tab is the one on screen
  const queueHeadClock = { id: 0, started: false, debounce: 0 };
  // Which assistant's backstop read answered the picture already on screen: its own `.finally` reads this and paints
  // nothing, which is what keeps a 4 s read from rebuilding a list nobody's data moved under.
  const queueSkipPaint = new Set();
  // The assistant whose pane the backstop should keep fresh, or null: the queue tab has to be the one on screen.
  function queueHeadVisibleId() {
    const view = typeof state !== "undefined" ? state?.assistantView : null;
    if (!view || view.subTab !== "queue" || !isAssistant(view.assistant)) return null;
    return String(view.assistant);
  }
  function queueHeadRefresh({ quiet = false } = {}) {
    const id = queueHeadVisibleId();
    if (!id) return Promise.resolve();
    if (typeof document !== "undefined" && document.hidden) return Promise.resolve(); // nobody is reading it
    return loadQueue(id, { quiet });
  }
  // The existing deceleration: one read per burst of frames, never one per frame.
  function queueHeadHookStream() {
    const es = typeof state !== "undefined" ? state?.es : null;
    if (!es || typeof es.addEventListener !== "function" || es.__queueHead) return;
    es.__queueHead = true;
    es.addEventListener("jobs", () => {
      clearTimeout(queueHeadClock.debounce);
      queueHeadClock.debounce = setTimeout(() => void queueHeadRefresh(), QUEUE_HEAD_FRAME_MS);
    });
  }
  // THE BACKSTOP. One timer at a time, re-armed by its own callback: `setTimeout`, never `setInterval`, so a page that
  // counts its intervals (and a test that asserts the count) sees this pane start none.
  function queueHeadBackstop() {
    queueHeadClock.id = setTimeout(() => {
      queueHeadHookStream(); // a stream the panel reconnected is a new object and needs its own listener
      void queueHeadRefresh({ quiet: true });
      queueHeadBackstop();
    }, QUEUE_HEAD_BACKSTOP_MS);
    // A node process (a test, a tool) must not be held open by a page timer: the panel's own page has no such handle.
    if (queueHeadClock.id && typeof queueHeadClock.id.unref === "function") queueHeadClock.id.unref();
  }
  function queueHeadStart() {
    if (queueHeadClock.started) return;
    queueHeadClock.started = true;
    queueHeadHookStream();
    queueHeadBackstop();
  }

  function loadQueue(id = activeSessionId(), options = {}) {
    const quiet = options && options.quiet === true;
    // ONE read per assistant at a time. A paint that arrives while a read is in flight joins that read instead of
    // starting a second: the pane is repainted by the board poll and by the read's own completion, so without this
    // guard an answer that lands in 62 ms could start a request per paint.
    const running = queueInflight.get(id);
    if (running) return running;
    const seq = (queueSeq.get(id) || 0) + 1;
    queueSeq.set(id, seq);
    const fresh = () => seq === (queueSeq.get(id) || 0);
    const prior = queueCache.get(id);
    queueCache.set(id, { ...prior, loading: true, error: null });
    // THE HEAD, NOT THE STORE, AND THE HEAD DOES NOT GROW (queue row 1616). The page of finished rows the pane draws is
    // the head's 30 plus whatever pages the reader has asked the archive for; the head read stays at its own page, so a
    // press re-reads 35 rows and one page instead of re-sending the queue at 60, 90, 200.
    const head = QUEUE_HEAD_DONE;
    // The pane is painted by the caller; this only refreshes the cache and asks for one repaint of the pane the reader
    // is looking at. A second tab's answer repaints nothing.
    const read = apiFetch(`/api/assistant/queue?assistantId=${encodeURIComponent(id)}&head=${encodeURIComponent(head)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        // A HEAD CARRIES NO ASSISTANT STATE (the board's own frames do), so this only applies one when the answer has
        // one - which is what a full read still answers with.
        if (d.assistant) applyAssistant(d.assistant);
        if (!fresh()) return; // a newer read or a write has landed; this answer describes a moment already gone
        const before = queueCache.get(id) || {};
        const sig = queueViewSig(d.queue);
        queueCache.set(id, { view: d.queue, error: null, loading: false, at: Date.now(), sig });
        // THE QUIET READ DOES NOT REPAINT THE SAME PICTURE. A backstop that answers what is already on screen leaves the
        // DOM alone (an open disclosure stays open, a selection stays selected); a frame, a press and a first read all
        // repaint, as they always did - see the `.finally` below, which is where every paint of this read has always
        // happened.
        if (quiet && before.view && before.sig && before.sig === sig) queueSkipPaint.add(id);
      })
      .catch((err) => {
        queueSkipPaint.delete(id);
        if (!fresh()) return;
        const last = queueCache.get(id) || {};
        queueCache.set(id, { ...last, loading: false, error: String((err && err.message) || err), at: Date.now() });
      })
      .finally(() => {
        queueInflight.delete(id);
        // WITHOUT force. A forced repaint calls loadQueue again, and a read that repaints itself by force is a spinner
        // with no end — that was the defect: the pane never left "reading its queue…" and every superseded answer was
        // dropped by the sequence guard. An empty store and a failed read are STATES the pane draws, not reasons to
        // read again; Retry is the reader's own second attempt.
        if (queueSkipPaint.delete(id)) return;
        const view = state.assistantView;
        if (view && view.subTab === "queue" && view.assistant === id) renderAssistantQueue(id);
      });
    queueInflight.set(id, read);
    return read;
  }

  // ONE PAGE OF THE ARCHIVE (queue row 1616), asked for by a press and nothing else. It answers drawing fields only, so a
  // page row is a head row - it carries `summary: true` and its fold asks for the record - and it is APPENDED: a row the
  // pane already holds is not added twice, which is what keeps a row that settled between two pages (and so is in the
  // head's page as well as in a page beneath it) drawn exactly once.
  function loadQueueOlder(id = activeSessionId()) {
    const rec = queueOlderOf(id);
    if (rec.loading) return rec.inflight || Promise.resolve();
    const view = queueCache.get(id)?.view;
    const cursor = queueOlderCursor(id, view);
    if (!cursor) {
      rec.more = false;
      return Promise.resolve();
    }
    rec.loading = true;
    rec.error = null;
    rec.attempts += 1;
    const read = apiFetch(`/api/assistant/queue?assistantId=${encodeURIComponent(id)}&done=${QUEUE_HEAD_PAGE}&before=${encodeURIComponent(cursor)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        const page = d.queue?.page || {};
        const rows = Array.isArray(d.queue?.tasks) ? d.queue.tasks : [];
        // THE PAGE ANSWERS THE OPEN SET TOO (queue row 1649), and this record holds the ARCHIVE: a page's open row is
        // a snapshot of a row the head already carries, and holding it here would keep drawing it as open after it
        // settled and fell off the head's page. The archive record takes finished rows only; the head stays the one
        // source of what is open.
        const archive = rows.filter((row) => row && row.state === "done");
        const held = new Set(rec.rows.map((t) => String(t && t.id)));
        for (const row of archive) {
          const key = String(row && row.id);
          if (!key || held.has(key)) continue;
          held.add(key);
          rec.rows.push(row);
        }
        rec.pages += 1;
        rec.cursor = page.next ? String(page.next) : null;
        rec.more = page.more === true;
        rec.remain = Number.isFinite(Number(page.remain)) ? Number(page.remain) : null;
        rec.at = Date.now();
      })
      .catch((err) => {
        rec.error = String((err && err.message) || err);
      })
      .finally(() => {
        rec.loading = false;
        rec.inflight = null;
        // The answer is a page appended to the pane the reader is looking at, so that pane is repainted; another
        // assistant's pane is untouched, and a paint here starts no read of its own (attempts already paid for it).
        const seen = state.assistantView;
        if (seen && seen.subTab === "queue" && isAssistant(seen.assistant)) renderAssistantQueue(seen.assistant);
      });
    rec.inflight = read;
    return read;
  }

  // ONE ROW IN FULL, for the disclosure a head row cannot print (queue row 1615). A head carries no `detail`, no tree
  // history and no run ledger; opening a row's fold asks for that row alone (`?row=<id>`), merges it into the cached
  // view - so the next paint draws the full card - and swaps THAT card in place, with its fold left open.
  const queueRowInflight = new Map(); // `${assistant}:${id}` -> the read in flight
  function loadQueueRow(id, rowId) {
    const key = `${id}:${rowId}`;
    const running = queueRowInflight.get(key);
    if (running) return running;
    const read = apiFetch(`/api/assistant/queue?assistantId=${encodeURIComponent(id)}&row=${encodeURIComponent(rowId)}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        const row = Array.isArray(d.queue?.tasks) ? d.queue.tasks[0] : null;
        if (!row) throw new Error(`no task #${rowId} in that queue`);
        const cached = queueCache.get(id) || {};
        const view = cached.view;
        if (view && Array.isArray(view.tasks)) {
          const tasks = view.tasks.map((t) => (String(t.id) === String(row.id) ? row : t));
          if (!tasks.some((t) => String(t.id) === String(row.id))) tasks.push(row);
          queueCache.set(id, { ...cached, view: { ...view, tasks }, sig: queueViewSig({ ...view, tasks }) });
        }
        return row;
      })
      .finally(() => queueRowInflight.delete(key));
    queueRowInflight.set(key, read);
    return read;
  }

  // THE FOLD THAT HAS TO ASK. A head row's disclosure is drawn with a summary that says what is inside and a body that
  // is not in the record yet; opening it reads the row and redraws that one card with the fold open. The `toggle` event
  // does not bubble, so it is caught in the CAPTURE phase on the document - one listener for every pane and every row,
  // attached once, and a card that is not a head row's is left alone (it already has its body).
  function queueHeadToggle(e) {
    const el = e.target?.closest?.("details.as-task-more");
    if (!el || el.open !== true) return;
    if (String(el.dataset.asQload || "") !== "1") return;
    const card = el.closest?.(".as-task");
    const own = String(card?.dataset?.asQown || "");
    const rowId = String(card?.dataset?.asQrow || "");
    if (!own || !rowId) return;
    el.dataset.asQload = "0";
    void loadQueueRow(own, rowId)
      .then((row) => {
        el.dataset.asQload = "1"; // a failed read can be pressed again
        if (!row) return;
        const live = document.querySelector?.(`.as-task[data-as-qrow="${rowId}"][data-as-qown="${own}"]`);
        const kit = { own, jobs: queueJobs.byThread, byId: queueByIdOf(), alerts: state.assistant?.alerts || [] };
        if (live) {
          live.outerHTML = taskCardHtml(row, "full", kit);
          const again = document.querySelector?.(`.as-task[data-as-qrow="${rowId}"][data-as-qown="${own}"] details.as-task-more`);
          if (again) again.open = true;
        } else {
          renderAssistantQueue(own);
        }
      })
      .catch(() => {
        el.dataset.asQload = "1";
      });
  }
  // The rows by id the card's hold badge reads (`byId`): the pane's own list, from the cache, in the same shape the
  // painter hands `taskCardHtml`.
  function queueByIdOf(id = activeSessionId()) {
    const view = queueCache.get(String(id))?.view;
    return new Map((Array.isArray(view?.tasks) ? queueSorted(view.tasks) : []).map((t) => [Number(t.id), t]));
  }
  // THE PAGE'S ONE WIRING CALL (queue row 1615), made at build time beside the card warm-up above: the fold listener,
  // the jobs-frame hook and the backstop. It is called OUTSIDE the queue sub-tab region for the same reason the warm-up
  // is - the region is the unit the pane's tests evaluate - so a test drives the functions themselves and never has to
  // run a page's timers.
  function queueHeadWire() {
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      if (!document.__queueHeadToggle) {
        document.__queueHeadToggle = true;
        document.addEventListener("toggle", queueHeadToggle, true);
      }
    }
    queueHeadStart();
  }

  // GET /api/jobs, indexed by thread and keeping that thread's NEWEST turn — the same "latest" the card's head reads,
  // and the reason the queue does not ask the task record what its agents are doing. The answer cannot fail a paint:
  // a refused read leaves the last map in place, so the pane keeps the words it had rather than claiming everything
  // stopped. The clock is stamped on the way out either way, which is what stops a failing route from being retried on
  // every repaint.
  function loadQueueJobs() {
    if (queueJobs.inflight) return queueJobs.inflight;
    const read = apiFetch("/api/jobs?lines=0")
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        const byThread = new Map();
        for (const j of Array.isArray(d.jobs) ? d.jobs : []) {
          const thread = String(j.thread || "");
          if (!thread) continue;
          const prev = byThread.get(thread);
          if (!prev || String(j.startedAt || "").localeCompare(String(prev.startedAt || "")) >= 0) byThread.set(thread, j);
        }
        queueJobs.byThread = byThread;
      })
      .catch(() => {
        /* keep the last answer: an unreadable route is not every run having stopped */
      })
      .finally(() => {
        queueJobs.at = Date.now();
        queueJobs.inflight = null;
        // One repaint of the pane on screen, WITHOUT force: a forced paint asks for a read, and a read that repaints
        // itself by force is the spinner the queue pane was fixed for once already.
        const view = state.assistantView;
        if (view && view.subTab === "queue" && isAssistant(view.assistant)) renderAssistantQueue(view.assistant);
      });
    queueJobs.inflight = read;
    return read;
  }

  // Which row's picker is open is the record above; this paints the DOM from it, so opening one closes the other and a
  // repaint (which rebuilds the markup with `hidden` already right) needs no special case.
  function paintQueueMove() {
    for (const pop of document.querySelectorAll("[data-as-qmove-pop]")) {
      const on = qmoveOpen.has(String(pop.dataset.asQmovePop || ""));
      pop.hidden = !on;
      const btn = pop.parentElement ? pop.parentElement.querySelector("[data-as-qmove-open]") : null;
      if (btn) btn.setAttribute("aria-expanded", on ? "true" : "false");
    }
  }
  function closeQueueMove() {
    if (!qmoveOpen.size) return;
    qmoveOpen.clear();
    paintQueueMove();
  }
  // One picker at a time: opening a second one closes the first, and pressing the open one's ➡️ closes it. A pick is a
  // plain data-as-qact="reassign" press with data-as-qmove-to, so the write path below is the same route it always was.
  function toggleQueueMove(key) {
    const k = String(key || "");
    if (!k) return;
    if (qmoveOpen.has(k)) qmoveOpen.delete(k);
    else {
      qmoveOpen.clear();
      qmoveOpen.add(k);
    }
    paintQueueMove();
  }

  async function queueAct(id, action, body = {}) {
    try {
      const d = await asPost("/api/assistant/queue", { assistantId: id, action, ...body });
      // The route answers with the assistant's whole state and the queue it just wrote, so the pane repaints from the
      // same answer the tab would have fetched — no second read, and no window where the row says "running" while the
      // file says "queued".
      // A read that was already in flight when this write landed describes the queue as it was BEFORE the write, so
      // this write supersedes it rather than letting it repaint the old list over the new one.
      queueSeq.set(id, (queueSeq.get(id) || 0) + 1);
      if (d.queue) queueCache.set(id, { view: d.queue, error: null, loading: false, at: Date.now() });
      // A Move answers with the queue the task landed in as well. Caching it keeps the OTHER assistant's pane honest
      // without a second request — and a read of that pane already in flight describes the queue before the move, so it
      // is superseded rather than allowed to repaint the target's list without the row that just arrived.
      if (d.movedTo?.assistantId) {
        queueSeq.set(d.movedTo.assistantId, (queueSeq.get(d.movedTo.assistantId) || 0) + 1);
        queueCache.set(d.movedTo.assistantId, { view: d.movedTo, error: null, loading: false, at: Date.now() });
      }
      renderAssistantQueue(id, true);
      return d;
    } catch (err) {
      setErr(`as-qerr-${String(id).replace(/^assistant-/, "")}`, String((err && err.message) || err));
      return null;
    }
  }
  // ---- end the queue sub-tab --------------------------------------------------------------------

  // THE PAGE ASKS FOR THE CARD'S FIRST LAYOUT HERE, once, at build time (queue row 1444). The scheduling is rAF then
  // idle, so the work lands after the first paint, and it does nothing at all until the rail has a width to warm at.
  // It is called OUTSIDE the queue sub-tab region on purpose: the region is the unit the pane's own tests evaluate in a
  // stub page, and a warm-up must never be something those tests have to run or stub.
  scheduleQueueCardWarmup();

  // THE WARM HEAD'S OWN WIRING (queue row 1615), at build time for the same reason: the one capture-phase listener that
  // reads a head row when its fold is opened, the jobs-frame hook, and the 4 s backstop (a timeout chain - this pane
  // starts no interval). A test drives `queueHeadToggle` / `queueHeadRefresh` / `loadQueue` itself instead.
  queueHeadWire();

  // What the entry point hands on: the paint and its two reads, the one write path, the re-attach press, the
  // picker's record and the one card (taskCardHtml), which the Initiatives tab calls in its compact mode - plus the
  // add form's two pickers' own two functions, which the panel's press listeners drive, and the no wave offer's three
  // doors (the chip's read, the add answer's record and the close) with the chip and the block they draw.
  return {
    renderAssistantQueue, loadQueue, queueAct, queueReattach,
    qmoveOpen, closeQueueMove, toggleQueueMove, taskCardHtml,
    loadQueueCatalogue, fillQueueStages,
    openQueueWaveSuggest, showQueueWaveSuggest, closeQueueWaveSuggest,
    queueWaveSuggestHtml, queueNoWaveChip, queueTreeGapChip,
    // THE WARM HEAD (queue row 1615): the read of one row a head's fold asks for, the three things that drive the read,
    // and the anchor that keeps the reader's place across a repaint. Exported so a test drives them by name rather than
    // through a page's timers.
    loadQueueRow, queueHeadWire, queueHeadToggle, queueHeadRefresh, queueHeadStart,
    queueAnchorTake, queueAnchorRestore, queueHeadVisibleId, QUEUE_HEAD_DONE, QUEUE_HEAD_BACKSTOP_MS,
    // THE ARCHIVE'S PAGES (queue row 1616): the one read a press buys, the record it appends to, the cursor it asks
    // from, the window arithmetic behind the press, and the control that draws the page's state.
    loadQueueOlder, queueOlder, queueOlderOf, queueOlderCursor, queueOlderMerged, queuePagesWanted, queueMoreHtml,
    QUEUE_HEAD_PAGE,
  };
};