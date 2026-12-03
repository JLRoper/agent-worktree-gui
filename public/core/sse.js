// core/sse.js — the panel's own EventSource, and the translation of every server frame into app calls.
//
// Extracted from public/app.js as M4 in .agentboard/refactor-research/frontend-app-js.md (§2, §5 step 3),
// moved line for line: lines 9199-9335 of public/app.js at ae528c7 — `setStream` and the whole of `connect`,
// 137 lines. Nothing renamed, nothing rewritten, no call site touched.
//
// `connect` is the contract surface: it closes the previous stream, opens /api/stream and registers its handlers
// (open, snapshot, row, project, drop, job, jobline, remote-write, remote-write-answered, settings, approval,
// approval-answered, jobs, assistant, heartbeat, error). `remote-write*` and `settings` were added with the
// remote-write permission box: the first two are the panel's own parked question about a push, the third is a
// settings change made anywhere else (another tab, or "Always allow" in the box). Three things about the rest are
// load-bearing and moved exactly as they were:
//
//   * the `project` handler does its own synchronous DOM surgery — read window.scrollY, capture the caret,
//     detach the section, put the old row nodes straight back into the fresh tbody before anything measures,
//     restore the scroll, then renderProjectRows. The plan's warning about this (the "table vanishes for
//     seconds" and page-clamp fixes, in the comments it carries) is why the handler moved with `connect` and
//     did not get split out.
//   * the `snapshot` handler accepts BOTH shapes — `d.data` and a bare payload (9212) — because
//     server.js:997 writes a bare snapshot on the first connection while every later broadcast wraps it.
//     Simplifying it to one shape would break the first frame.
//   * the `jobline` handler resolves the thread through state.jobs first (state.jobs.get(evt.id)?.thread),
//     which is the only reason a line can be attributed to the right card.
//
// The plan also records that `restart` is broadcast by the server and silently dropped here. That is left
// exactly as it was: this step moves code, it does not decide protocol questions.
//
// LOADED AS A CLASSIC SCRIPT, BEFORE app.js (see index.html). Both declarations are functions, so they stay
// page globals; boot() in app.js calls connect() after its first await, long after this file has been parsed.
//
// WHAT IT STILL REACHES OUT FOR (by name, at call time): state (M1), $ (core/dom-format.js), setStream's
// targets in the DOM, ten functions in M5 (applySnapshot, noteEventLife, projectSection, queueRow,
// refreshChips, removeRow, renderAll, renderProjectRows, reorderProjects, repaintAgentState), eight in M6
// (appendJobLine, beginDomMove, captureTyping, endDomMove, renderConversation, restoreAddAgent,
// scheduleRenderJobs, updateJob), flashProjectMs (M9), renderApprovals (M11) and applyAssistant
// (public/assistant.js, through the typeof guard).

function setStream(label, cls = "ok") {
  $("stream-state").textContent = label;
  $("health").className = `dot ${cls}`;
}

// A project event is worth a repaint only when it carries something the page does not already hold. The store sends
// one on every patch, changed or not (lib/store.js patchProject), and the board answered each one by rebuilding the
// project's section: forced layout reads, a fresh header, the rows moved across, a row repaint and a re-sort. On the
// reader's board 68 of 68 repeat events in 100 s were byte-identical to the last one for their project, and that
// handler was the most expensive path on the page (350 ms of main thread a minute, 0.48.1). Compared field by field
// over what the event carries: the snapshot's own `worktrees` list is not in it and is not re-serialised.
function projectEventIsNew(cur, patch) {
  if (!cur) return true;
  for (const k of Object.keys(patch || {})) {
    if (JSON.stringify(cur[k]) !== JSON.stringify(patch[k])) return true;
  }
  return false;
}

// The full snapshot is a few MB of JSON. Parsing it on the main thread was 1.2 s in the 2026-11-30 boot trace; the
// parse runs in a worker, and the row frames that arrive while it works are queued and replayed after it applies.
let snapshotWorker = null;
let snapshotSeq = 0;
const snapshotPending = new Map();
function parseSnapshotOffThread(text) {
  if (typeof Worker !== "function") return null;
  try {
    if (!snapshotWorker) {
      snapshotWorker = new Worker("/core/snapshot-parse-worker.js");
      snapshotWorker.onmessage = (e) => {
        const p = snapshotPending.get(e.data && e.data.id);
        if (!p) return;
        snapshotPending.delete(e.data.id);
        if (e.data.error) p.reject(new Error(e.data.error));
        else p.resolve(e.data.value);
      };
      snapshotWorker.onerror = () => {
        for (const p of snapshotPending.values()) p.reject(new Error("snapshot parse worker failed"));
        snapshotPending.clear();
        try {
          snapshotWorker.terminate();
        } catch {
          /* already gone */
        }
        snapshotWorker = null;
      };
    }
    const id = ++snapshotSeq;
    return new Promise((resolve, reject) => {
      snapshotPending.set(id, { resolve, reject });
      snapshotWorker.postMessage({ id, text });
    });
  } catch {
    return null;
  }
}

function connect({ waitForSnapshot = false } = {}) {
  if (state.es) state.es.close();
  // `shape=delta` is the page telling the server what it can apply: after the board frame, send only the rows and
  // panes the board did not carry, and on every later push only what changed (lib/snapshot-delta.js,
  // applySnapshotDelta in settings.js). A tab that predates this asks for nothing and is answered with the full
  // snapshot exactly as before, so a deploy can never blank a board a reader already had open.
  const es = new EventSource("/api/stream?shape=delta");
  state.es = es;
  state.awaitingStreamSnapshot = true;
  state.snapshotParsing = false;
  state.snapshotQueue = [];
  let finishInitial = () => {};
  const initialSnapshot = waitForSnapshot ? new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 10000);
    finishInitial = (received) => {
      clearTimeout(timer);
      resolve(received);
    };
  }) : null;
  for (const type of ["board", "snapshot", "row", "project", "drop", "job", "jobline", "remote-write",
    "remote-write-answered", "remote-write-review", "remote-write-review-done", "settings", "approval",
    "approval-answered", "jobs", "assistant", "held-replies", "treelist", "heartbeat"]) {
    es.addEventListener(type, () => {
      if (state.es === es) state.lastTransportAt = Date.now();
    });
  }
  es.addEventListener("open", () => {
    if (state.es !== es || state.paused) return;
    state.lastTransportAt = Date.now();
    setStream("● live");
  });
  // The BOARD frame, sent before the full snapshot on every connect: projects, rows, settings, tree list and hosts,
  // without the per-row todos/collisions or the job and assistant panes. Applying it here is what makes the board
  // clickable while the server is still building the full snapshot; the `snapshot` listener below then fills in the
  // rest (and resolves the initial connect).
  es.addEventListener("board", (e) => {
    if (state.es !== es || state.paused) return;
    state.lastEventAt = Date.now();
    applySnapshot(JSON.parse(e.data));
  });
  es.addEventListener("snapshot", (e) => {
    if (state.es !== es || state.paused) return;
    const raw = e.data;
    const apply = (d) => {
      state.lastEventAt = Date.now();
      applySnapshot(d.data ? d.data : d);
      state.lastSnapshotAt = Date.now();
      state.snapshotGeneration += 1;
      state.awaitingStreamSnapshot = false;
      // The panel's held replies, read once the page has a snapshot: a hold written by a tab that is gone (or by the
      // panel before this one loaded) belongs back on its card, and a hold the panel settled while this tab was away
      // must not be offered again. Idempotent, and a no-op after the first answer.
      if (typeof loadHeldReplies === "function") void loadHeldReplies();
      finishInitial(true);
    };
    const offThread = raw.length > 512 * 1024 ? parseSnapshotOffThread(raw) : null;
    if (!offThread) {
      apply(JSON.parse(raw));
      return;
    }
    // A big frame: parse it in the worker and hold the row frames that arrive meanwhile, then replay them in order
    // after the snapshot has applied. The board frame is already drawn, so the page stays usable.
    state.snapshotParsing = true;
    offThread
      .then((d) => {
        if (state.es === es && !state.paused) apply(d);
      })
      .catch(() => {
        if (state.es !== es || state.paused) return;
        try {
          apply(JSON.parse(raw));
        } catch {
          /* a malformed snapshot is the server's to fix; the next one replaces it */
        }
      })
      .finally(() => {
        if (state.es !== es) return;
        state.snapshotParsing = false;
        const queued = state.snapshotQueue.splice(0);
        for (const item of queued) {
          try {
            const evt = JSON.parse(item);
            state.events += 1;
            state.lastEventAt = Date.now();
            queueRow(evt.project, evt.row, { flash: evt.changed !== false && !evt.livenessOnly });
          } catch {
            /* one bad queued frame does not stop the rest */
          }
        }
      });
  });
  es.addEventListener("row", (e) => {
    if (state.snapshotParsing) {
      state.snapshotQueue.push(e.data);
      return;
    }
    const evt = JSON.parse(e.data);
    state.events += 1;
    state.lastEventAt = Date.now();
    // Liveness-only updates repaint the row but do not flash it: evidence blinks on and off
    // far more often than git state moves, and flashing for that is just noise.
    queueRow(evt.project, evt.row, { flash: evt.changed !== false && !evt.livenessOnly });
  });
  es.addEventListener("project", (e) => {
    const evt = JSON.parse(e.data);
    const known = state.projects.get(evt.project.name);
    // Nothing new: the section, its rows, the reader's place and caret are already what this event would draw.
    if (!projectEventIsNew(known, evt.project)) return;
    const cur = known || {};
    state.projects.set(evt.project.name, { ...cur, ...evt.project });
    refreshChips(evt.project.name);
    const sec = document.querySelector(`section.project[data-project="${CSS.escape(evt.project.name)}"]`);
    if (!sec) {
      renderAll();
      return;
    }
    // Replace only the section's own markup, then immediately repaint its rows: swapping the
    // whole section used to leave an empty <tbody> behind until the next full re-render,
    // which is what made the worktree table vanish for seconds at a time.
    // Read the page position BEFORE anything leaves the document. Reading scrollY forces a layout, and a layout with
    // this project's rows detached is exactly what clamps the reader upward when they are near the bottom of the page.
    const pageY = window.scrollY;
    // And the caret, for the same reason: this section is about to leave the page, taking the reply box the reader
    // is typing in with it. Once it is detached there is no focus left to capture, so it is read here and handed to
    // the row repaint below, which puts it back in the box it rebuilds.
    const typing = captureTyping(sec);
    // The section swap below takes every card and the inline add-agent field out of the page for an instant; bracketed
    // so their blur does not read as the reader leaving, and both are restored by the row repaint.
    beginDomMove();
    const oldBody = sec.querySelector(`[data-tbody="${CSS.escape(evt.project.name)}"]`);
    const oldRows = oldBody ? [...oldBody.childNodes] : [];
    const holder = document.createElement("div");
    holder.innerHTML = projectSection(evt.project.name);
    const freshHolder = holder.firstElementChild;
    // A project event replaces the whole section. If it was mid-flash (it had just moved because an
    // agent started in it), the replacement would silently drop the highlight.
    if (sec.classList.contains("flash")) {
      freshHolder.classList.add("flash");
      clearTimeout(freshHolder._flashT);
      freshHolder._flashT = setTimeout(() => freshHolder.classList.remove("flash"), flashProjectMs() + 40);
    }
    sec.replaceWith(freshHolder);
    // The fresh section arrives with an empty tbody. Put the rows that were on screen straight back into it, before
    // anything measures, so the document never lays out with the project missing: the swap takes the section out and
    // the rows back in between two statements, and nothing in between reads the layout.
    const newBody = freshHolder.querySelector(`[data-tbody="${CSS.escape(evt.project.name)}"]`);
    if (oldRows.length && newBody) newBody.replaceChildren(...oldRows);
    state.tbodyEls.set(evt.project.name, newBody);
    if (window.scrollY !== pageY) {
      const maxY = Math.max(0, document.scrollingElement.scrollHeight - window.innerHeight);
      window.scrollTo({ top: Math.min(pageY, maxY) });
    }
    renderProjectRows(evt.project.name, { typing });
    endDomMove();
    restoreAddAgent(freshHolder);
    // A project whose rows really did grow or shrink moves the document. This handler is one synchronous step, so a
    // scroll that moved under it is a clamp, not the reader: put them back before the board re-sorts under them.
    if (window.scrollY !== pageY) {
      const maxY = Math.max(0, document.scrollingElement.scrollHeight - window.innerHeight);
      window.scrollTo({ top: Math.min(pageY, maxY) });
    }
    reorderProjects();
  });
  es.addEventListener("drop", (e) => {
    const evt = JSON.parse(e.data);
    removeRow(evt.project, evt.path);
  });
  es.addEventListener("job", (e) => {
    state.lastEventAt = Date.now();
    const job = JSON.parse(e.data).job;
    updateJob(job);
    // A job being created, re-statused or finished is news about the worktree that owns it.
    if (job) noteEventLife(job.thread || job.id);
  });
  es.addEventListener("jobline", (e) => {
    const evt = JSON.parse(e.data);
    // A line on a run's own stream is the freshest proof the panel's live path is working, so it stamps the board's
    // liveness clock exactly like a `job` or `row` frame does. Without this stamp, a card writing seven lines a
    // second read 33 s stale to the 30 s safety net (app.js), which then rebuilt the whole board — every card, every
    // row — mid-stream, on a card that was demonstrably alive. That is mechanism #3 in docs/jitter-synthesis.md.
    state.lastEventAt = Date.now();
    appendJobLine(evt);
    // Every line an agent writes is proof that its worktree is being worked in right now - the freshest sign of
    // life there is, and one the scanner only finds out about on its next pass.
    noteEventLife(state.jobs.get(evt.id)?.thread || evt.thread || evt.id);
  });
  // The panel's own permission box for a remote write (lib/remote-writes.js): a worker's push parked by the guard
  // the panel installed, or the panel's own merge flow asking before it pushes. Same dock, same box chrome.
  es.addEventListener("remote-write", (e) => {
    const r = JSON.parse(e.data).request;
    if (!r || !r.id) return;
    // A re-broadcast (the same ask posted twice) must not resurrect a card this page already answered.
    if (state.rwDecided.has(String(r.id))) return;
    state.lastEventAt = Date.now();
    state.rwPending.set(r.id, r);
    renderApprovals();
  });
  es.addEventListener("remote-write-answered", (e) => {
    const evt = JSON.parse(e.data);
    const r = state.rwPending.get(evt.id) || null;
    state.rwPending.delete(evt.id);
    // The record keeps what it needs to find its agent later: a decided write has no thread of its own, so the tree
    // and branch travel with it and `dockGoto` resolves them through state.jobs.
    state.rwDecided.set(evt.id, {
      id: evt.id,
      choice: evt.choice || "deny",
      why: evt.why || "",
      command: r?.command || "",
      worktree: r?.worktree || evt.worktree || "",
      branch: r?.branch || evt.branch || "",
      kind: evt.kind || r?.kind || "push",
      expired: Boolean(evt.expired),
      // A dismissal is not a denial the reader chose: the asker was gone, and the receipt says so rather than
      // crediting the reader with a decision about the write.
      dismissed: Boolean(evt.dismissed),
      at: Date.now(),
    });
    renderApprovals();
  });
  // The asker behind a panel card stopped polling: the card is its own state, with a Dismiss and no choices.
  es.addEventListener("remote-write-orphaned", (e) => {
    const evt = JSON.parse(e.data);
    const r = state.rwPending.get(evt.id) || state.rwPending.get(evt.requestId);
    if (!r) return;
    r.orphaned = true;
    renderApprovals();
  });
  // A write that went through WITHOUT a question (this clone's policy is `allow`, or the tree was started to land):
  // the guard reports it and the panel only broadcasts once the remote shows the branch, so this is a write that
  // really happened. It is drawn as its own review card — Keep, or an Unwind that names exactly what it would do.
  es.addEventListener("remote-write-review", (e) => {
    const r = JSON.parse(e.data).review;
    if (!r || !r.id) return;
    state.lastEventAt = Date.now();
    state.rwReviews.set(r.id, r);
    renderApprovals();
  });
  es.addEventListener("remote-write-review-done", (e) => {
    const evt = JSON.parse(e.data);
    if (evt.action === "keep") state.rwReviews.delete(evt.id);
    else if (evt.review && evt.review.id) state.rwReviews.set(evt.review.id, evt.review);
    renderApprovals();
  });
  // THE TREE LIST (lib/tree-cache.js). Two moments, one frame type: a pass that enumerated every project's tree list
  // just completed (so an agent may now be judged unattached, and the "waiting for the scan" group ends), and the count
  // of rows still served from the cached file has moved. Neither carries rows - those arrive as their own `row` events -
  // so this is a flag repaint, never a board rebuild.
  es.addEventListener("treelist", (e) => {
    if (state.es !== es || state.paused) return;
    const evt = JSON.parse(e.data);
    state.lastEventAt = Date.now();
    applyTreeList(evt.treeList, { completed: evt.completed || null });
  });
  // A settings change made anywhere (the Settings row, another tab, "Always allow" in the permission box): the page
  // repaints from the numbers the server just wrote, rather than keeping its own copy of a policy.
  es.addEventListener("settings", (e) => {
    const d = JSON.parse(e.data);
    if (!d.settings) return;
    state.lastEventAt = Date.now();
    applySettings(d.settings);
  });
  es.addEventListener("approval", (e) => {
    const r = JSON.parse(e.data).request;
    if (!r || !r.id) return;
    if (state.rwDecided.has(String(r.id))) return; // answered here already: a replay is not a new card
    state.approvals.set(r.id, r);
    renderApprovals();
    // The agent that is blocked now says "waiting on you" instead of just "running".
    if (r.thread) {
      noteEventLife(r.thread);
      renderConversation(r.thread);
    }
  });
  es.addEventListener("approval-answered", (e) => {
    const evt = JSON.parse(e.data);
    const r = state.approvals.get(evt.id);
    state.approvals.delete(evt.id);
    renderApprovals();
    if (r && r.thread) {
      noteEventLife(r.thread);
      renderConversation(r.thread);
    }
  });
  // The asker behind a transport request stopped polling: nobody will collect an answer, so the card is its own
  // state - one Dismiss, no Allow once and no Deny (public/board/approvals.js `orphanedAskHtml`).
  es.addEventListener("approval-orphaned", (e) => {
    const evt = JSON.parse(e.data);
    const r = state.approvals.get(evt.id) || state.approvals.get(evt.requestId);
    if (!r) return;
    r.orphaned = true;
    renderApprovals();
  });
  es.addEventListener("jobs", (e) => {
    state.lastEventAt = Date.now();
    state.jobs.clear();
    for (const j of JSON.parse(e.data).jobs) state.jobs.set(j.id, j);
    scheduleRenderJobs();
    repaintAgentState();
  });
  // The sentry's own state: a new alert, a dismissed one, a watch closing, a settings change from another tab.
  es.addEventListener("assistant", (e) => {
    state.lastEventAt = Date.now();
    const d = JSON.parse(e.data);
    if (d.assistant && typeof applyAssistant === "function") applyAssistant(d.assistant);
  });
  // The panel's held replies, as it settles them (its own boot replay, or a hold this page asked for): a settled record
  // comes off the queue here, so a card never promises a queue that has already gone out.
  es.addEventListener("held-replies", (e) => {
    state.lastEventAt = Date.now();
    const d = JSON.parse(e.data);
    const list = d?.held?.replies || d?.replies;
    if (Array.isArray(list) && typeof applyHeldReplies === "function") applyHeldReplies(list);
  });
  es.addEventListener("heartbeat", (e) => {
    state.pool = JSON.parse(e.data).pool;
  });
  es.addEventListener("error", () => {
    if (state.es === es && !state.paused) {
      state.awaitingStreamSnapshot = true;
      setStream("reconnecting…", "warn");
      finishInitial(false);
    }
  });
  return initialSnapshot;
}

window.WMApp = window.WMApp || {};
window.WMApp.core = window.WMApp.core || {};
// Published for the later steps of the split; nothing reads it yet.
window.WMApp.core.sse = { setStream, connect };
