// The assistant queue's prefix: /api/assistant/queue, both of its methods and its 405.
//
// Step 8 of docs/reports/module-map-2026-11-07.html cuts one route prefix at a time into routes/, mounted from a table
// in server.js. The report names no prefix first, so the queue went first: its handlers were already the most cohesive
// set, and the only thing server.js still held for this prefix was the mount itself. The handler below is lifted
// verbatim from lib/assistant/queue.js, which keeps the schema, the transitions and the file; the transport helpers
// still travel in from the composition root, so this file knows no HTTP layer and a test can drive the handler with
// stub sendJson/readBody/authorised helpers and a real Assistant over a temp directory.
//
//   GET  /api/assistant/queue?assistantId=<id>   one assistant's queue, decorated and counted. With no id, every
//                                                assistant's, in one read.
//   GET  /api/assistant/queue?assistantId=<id>&head=30
//                                                THE WARM HEAD (queue row 1615): the open rows plus the newest 30 finished
//                                                ones, the store's counts and stamp, and NO assistant state. The read a
//                                                pane makes on every jobs frame and on a 4 s backstop.
//   GET  /api/assistant/queue?assistantId=<id>&row=1601
//                                                ONE row, in full - what a head row's disclosure asks for when it is
//                                                opened (the head carries no `detail`).
//   GET  /api/assistant/queue?assistantId=<id>&done=30&before=<cursor>
//                                                ONE PAGE OF THE ARCHIVE, APPENDED TO THE OPEN SET (queue rows 1616
//                                                and 1649): every open row as it stands, then at most 30 finished rows
//                                                older than the cursor, drawing fields only, with the store's counts,
//                                                the cursor for the page below it (`next`), how many rows remain
//                                                (`page.remain`), and the two fields that say the answer is smaller than
//                                                the queue - `total` (the store's row count) and `truncated`. `before`
//                                                cuts the ARCHIVE and never an open row; `done` larger than the archive
//                                                with no `before` carries every row and reads `truncated: false`.
//                                                The cursor is `<the row's own stamp>~<its id>` - the head's answer
//                                                carries the first one as `page.next` - or a row id on its own. A page
//                                                read carries no assistant state and no digest, exactly like a head.
//
// THE ONE-ROW READ IS THE DOOR A BRIEF'S "read row N first" NEEDS, AND THIS IS ITS NAME (queue row 1735). Every brief
// cut on this board opens with that sentence and none of them said where the row is read, so a worker guessed
// `GET /api/queue`, got a 404 from a path no build ever served, and closed with "I never read row 1711's text". No
// second door is wanted: `?row=<n>` over this prefix already answers title, detail, reason, files, state, thread,
// runId and notes for ONE row, and carries no assistant state. Two refusals keep a caller from missing that. The
// guessed path is answered by server.js with a 404 whose body names this prefix and the one-row recipe, and a `?row=`
// sent without `assistantId` is a 400 naming the parameter - it used to fall through to the list form and answer the
// whole board (2,631,956 bytes measured on the live panel) as if the row had been read.
//   POST /api/assistant/queue                     {assistantId?, action, ...} - add | edit | note | steer | state | requeue | continue | reassign |
//                                                reorder | pipeline | pipeline-release | allow-overlap | delete.
//                                                `steer` is the ONE action here that writes no queue file: it names a thread (or a jobId)
//                                                and a text, resolves the live job's runId and posts to that run's own
//                                                `POST /v1/runs/{id}/steer` (lib/assistant/steer.js), then answers which of the two
//                                                outcomes the gateway gave - DELIVERED, or PENDING when the run ended first and the text
//                                                did NOT reach the worker. It is structurally incapable of starting a second run, and a
//                                                refusal is answered verbatim with the remedy (`use TO for a new run, or write to its
//                                                queue row`). `rowId` appends the same outcome to that queue row as a note.
//                                                `requeue` is the repair a STALE running row offers: it refuses a row
//                                                that is not running, and refuses one still being carried by a live run,
//                                                then clears the dead runId, marks the row queued and journals the reason.
//                                                `allow-overlap` is the one recorded way past a lane refusal: it
//                                                stores the file, the live holder row, who allowed it and why (see
//                                                lib/spawn-check.js `laneRefusal`). `add` and `edit` take
//                                                an optional `project` (the panel writes it at a cut, a script may post
//                                                a path), and `edit` also takes `runId` - the gateway run (or panel job
//                                                id) the row is on, so a row FILED after the fact can be read against
//                                                the run it names instead of the tree fallback; `edit` also takes
//                                                `wave` - the wave id the card joins, absent to leave it where it is
//                                                and null or empty to take it out - because membership is the task's own
//                                                field and no wave record lists its members. `edit` and `add` take
//                                                `budget` - the run's wall-clock budget in seconds, carried onto the
//                                                job at the cut (queue row 915); a number that is not positive is
//                                                refused 400 with `queue-budget`. `add` also takes
//                                                `wave` (the same field `edit` takes, and the one the digest's one-press
//                                                attach prints) or `waveId` - the wave the new card joins - and both doors
//                                                resolve the wave's initiative onto the task as `initiativeId` in the same
//                                                write (lib/wave-initiative.js), so the card draws its initiative chip
//                                                straight away; clearing the wave clears the derived initiative. A wave id the
//                                                panel's wave store does not hold is REFUSED BY NAME on both doors and
//                                                nothing is written (queue row 1766): an add that cannot attach the wave it
//                                                names creates no row, rather than creating one whose wave does not count it.
//                                                Naming two different ids (`wave` and `waveId`) in one add is refused the same
//                                                way. `add` also takes
//                                                `pipeline` + `stage`: a row can be FILED
//                                                onto a stage in the one write that creates it, instead of an add and a
//                                                pipeline write with a crash window between them. `pipeline` puts an
//                                                existing task on a stage or clears it back to assistant-decides.
//                                                `edit` also takes `supersededBy` - the pull request number that carried
//                                                a row's work when the row's own PR was closed unmerged (queue row
//                                                1779); it is set with a positive number, cleared with `null` or
//                                                `""`, and a value that is not a number is refused 400 by name. The
//                                                `state` action also takes `abandoned`, the closed state for work a
//                                                person DROPPED, and it REQUIRES `reason`: an abandonment is a
//                                                decision, and the sentence deciding it is the row's only record.
//
// `assistant.queueView`/`queueMutate` own the file path and the read-modify-write; this adapter owns the status codes
// and the wire shape. A refusal carries the same sentence the Assistant would have thrown, so a failed write in the
// page and a failed write in a script read the same way.

import { QUEUE_HEAD_DONE, QUEUE_HEAD_MAX } from "../lib/assistant/queue-ops.js";
import { profileReport, timeSync, withProfile } from "../lib/read-profile.js";
import { steerLiveRun } from "../lib/assistant/steer.js";
import { refuseWrite } from "../lib/http/transport.js";

/** The one path this prefix answers, and the row the mount table in server.js matches on. */
export const QUEUE_PATH = "/api/assistant/queue";
/** The no wave chip's read: the candidate waves and initiatives for ONE row (lib/wave-suggest.js). */
export const SUGGEST_PATH = "/api/assistant/queue/suggest";

/**
 * How many finished rows the read is asking the WARM HEAD for (queue row 1615). Absent (`?head` not sent) is 0 - the
 * read is not asked for, and the answer is the whole queue it always was. `?head` with no number, or a number that is
 * not positive, is the default page; a number above the ceiling is clamped rather than refused, because the caller is
 * asking for "the newest rows" and a bound is this route's job.
 */
function headOf(params) {
  if (!params.has("head")) return 0;
  const raw = Math.floor(Number(params.get("head")) || 0);
  const want = raw > 0 ? raw : QUEUE_HEAD_DONE;
  return Math.max(1, Math.min(want, QUEUE_HEAD_MAX));
}

/**
 * The page the read is asking the ARCHIVE for (queue rows 1616 and 1649). `?done=<n>` present means this is a page
 * read, and `before` is the cursor it asks from - the `<stamp>~<id>` a page answer carried as `next`, or a row id on its
 * own. `null` means the read is not a page, so every caller that does not send `done` is exactly what it was. A page is
 * never the whole queue: the OPEN rows ride on every page (they are not the archive, and `before` does not cut them),
 * which is what a caller asking "what is open" with a `done=` URL is owed.
 */
function pageOf(params) {
  if (!params.has("done")) return null;
  return { done: params.get("done"), before: params.get("before") };
}

function queueIndexPipelineRun(run) {
  if (run == null) return undefined;
  if (typeof run !== "object" || Array.isArray(run)) return run;
  const out = {};
  if (typeof run.pipeline === "string") out.pipeline = run.pipeline;
  if (typeof run.stage === "string") out.stage = run.stage;
  return out;
}

function queueIndexTask(task = {}) {
  const out = {
    id: task.id,
    title: task.title,
    state: task.state,
    summary: true,
  };
  if (task.owner) out.owner = task.owner;
  if (task.order != null) out.order = task.order;
  if (task.notice) out.notice = true;
  const pipelineRun = queueIndexPipelineRun(task.pipelineRun);
  if (pipelineRun !== undefined) out.pipelineRun = pipelineRun;
  return out;
}

function queueIndexView(view = {}) {
  return {
    assistantId: view.assistantId,
    name: view.name,
    found: view.found,
    error: view.error ?? null,
    stamp: view.stamp || "",
    counts: view.counts || {},
    index: true,
    tasks: Array.isArray(view.tasks) ? view.tasks.map(queueIndexTask) : [],
  };
}

export function createQueueRoutes({ assistant, config = {}, sendJson, readBody, authorised } = {}) {
  if (!assistant) throw new Error("createQueueRoutes needs the Assistant instance");
  // The transport helpers travel in from the composition root rather than being imported here: this module then owns
  // no HTTP knowledge at all, and a test can drive the handler with stubs and a real Assistant over a temp directory.
  if (typeof sendJson !== "function" || typeof readBody !== "function" || typeof authorised !== "function") {
    throw new Error("createQueueRoutes needs sendJson, readBody and authorised from the server's transport");
  }
  return async function queueRoutes(req, res, route, url) {
    if (route !== QUEUE_PATH && route !== SUGGEST_PATH) return false;
    const params = url?.searchParams || new URL(req.url || "/", "http://127.0.0.1").searchParams;
    const id = params.get("assistantId") || undefined;

    // THE NO WAVE CHIP'S READ (queue row 1243). It answers the candidates for one row and writes nothing: the chip is
    // a link to attach, and the only attach is the queue's own edit door. A row that is not in the named queue is a
    // 404 with the sentence that says which queue was read.
    if (route === SUGGEST_PATH) {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: `${req.method} is not allowed on ${SUGGEST_PATH}` });
        return true;
      }
      const taskId = params.get("task") || params.get("taskId") || "";
      try {
        const out = assistant.queueSuggestFor(id, taskId);
        if (!out || out.ok === false) {
          sendJson(res, 404, { error: (out && out.error) || `no task #${taskId}` });
          return true;
        }
        sendJson(res, 200, out);
      } catch (err) {
        const code = err && err.code === "assistant-unknown" ? 404 : 500;
        sendJson(res, code, { error: String((err && err.message) || err) });
      }
      return true;
    }

    if (req.method === "GET") {
      // `?profile=1` asks this read for its own phases and operation counts (lib/read-profile.js); the tab never sends
      // it. It is how a reader waiting on the tab gets the two numbers that say where the wait went: the list read's
      // milliseconds, and how many tree stats and reads are behind them.
      const wanted = String(params.get("profile") || "") === "1";
      const indexOnly = String(params.get("index") || "") === "1";
      // THE WARM HEAD AND THE ONE ROW (queue row 1615). Both are OPTIONS on the same read, and neither changes what a
      // caller that sends neither gets:
      //
      //   ?head=<n>     the open rows plus the newest n finished ones, with the store's counts and stamp. It does NOT
      //                 carry the assistant's own state (`assistant.state()` is 242 KB of settings, rules and watches
      //                 measured on the live panel): the board's own frames carry that, and a read that a pane makes
      //                 every four seconds must not re-send it.
      //   ?row=<id>     ONE row, in full (the row a head's disclosure opened asks for its detail and bodies).
      const head = headOf(params);
      const rowId = String(params.get("row") || "").trim();
      // THE ARCHIVE'S PAGE (queue row 1616) is a third option on the same read, and the one the "load older" press asks
      // for: `?done=<n>&before=<cursor>` answers at most n finished rows under the cursor, drawing fields only, with the
      // store's counts, the cursor for the page below it and how many rows remain.
      const page = pageOf(params);
      // ONE ROW NEEDS THE QUEUE IT BELONGS TO (queue row 1735). A `row=` sent with no `assistantId` used to fall
      // straight through to the list form below and answer EVERY queue plus the whole assistant state with 200 -
      // 2,631,956 bytes measured on the live panel - while the caller asked for one row and nothing in the answer said
      // it had not been given it. That is exactly the blob the one-row read exists to avoid, so it is refused by name
      // instead, with the parameter that is missing and a recipe that can be pasted back. A bare `row=` is NEVER
      // resolved across queues: a row id names a row in one queue only (AGENTS.md), so a join would answer another
      // assistant's row under this one's name - the refusal says which read names every queue's own id instead.
      if (rowId && !id) {
        sendJson(res, 400, {
          error: `?row=${rowId} names one row and needs the queue it belongs to: send assistantId too, GET ${QUEUE_PATH}?assistantId=<id>&row=${rowId}`,
          parameter: "assistantId",
          recipe: `${QUEUE_PATH}?assistantId=<id>&row=${rowId}`,
          queues: `${QUEUE_PATH} with no assistantId lists every queue, each carrying its own assistantId`,
        });
        return true;
      }
      try {
        // ONE CONTEXT FOR THE WHOLE ANSWER. It is a summary of every job plus an index of every row, and the list form
        // below asks for every assistant's queue - so building it per queue multiplied the same work by the number of
        // assistants on the panel. It does not change between these reads: nothing here writes.
        const context = assistant.queueContext();
        // THE REPORT IS BUILT INSIDE THE PROFILE, not after it: `profileReport()` reads the request's own store, and a
        // call after the `await` is in the caller's context, where there is none - which answers `null` and looks
        // exactly like a route that never profiled anything.
        const answer = await withProfile(wanted, async () => {
          if (id && rowId) {
            const one = { queue: timeSync("queue views", () => assistant.queueRowView(id, rowId, context)) };
            if (!one.queue) return null;
            if (wanted) one.profile = profileReport();
            return { ...one, row: Number(rowId) };
          }
          // THE ARCHIVE'S PAGE (queue rows 1616 and 1649). It is answered like a head - no assistant state, no digest -
          // because it is the same kind of read: a pane's paint, bought by a press. It carries the OPEN rows as well as
          // the page, and `total`/`truncated` say when the answer is smaller than the store, so a `done=` URL can never
          // read as "nothing is open". A `before` that is not a cursor is a 400 with the sentence that says what one
          // looks like; answering the first page instead would be a page nobody asked for, and a caller walking the
          // archive would read it as a repeat.
          if (id && page) {
            const answered = assistant.queuePageView(id, page, context);
            if (!answered || answered.ok === false) {
              return { refusal: String((answered && answered.error) || "the page was refused"), recipe: "page" };
            }
            const { ok: _answered, ...view } = answered;
            const one = { queue: view };
            if (wanted) one.profile = profileReport();
            return one;
          }
          if (id) {
            const raw = timeSync("queue views", () => (head ? assistant.queueView(id, context, { head }) : assistant.queueView(id, context)));
            const one = { queue: indexOnly && !head ? queueIndexView(raw) : raw };
            // A HEAD OR INDEX ANSWER CARRIES NO ASSISTANT STATE, and says so with `head` or `index` so a caller can
            // tell the shapes apart without reading the queue. The full read keeps the payload it has always had.
            if (!head && !indexOnly) one.assistant = assistant.state();
            if (wanted) one.profile = profileReport();
            return one;
          }
          // The list form: one view per assistant, the same shape a single read returns. The digest is computed here
          // rather than in the page so the preamble and the tab cannot disagree about what "top of the queue" means.
          // `?index=1` returns the slim task index with no assistant state and no digests.
          const rawQueues = timeSync("queue views", () => (assistant.assistants || []).map((rec) => assistant.queueView(rec.id, context)));
          const list = indexOnly
            ? { queues: rawQueues.map(queueIndexView), index: true }
            : { queues: rawQueues, assistant: assistant.state() };
          if (wanted) list.profile = profileReport();
          return list;
        });
        if (!answer) {
          // The one row read that named nothing: the sentence names the queue that was read, as every refusal here does.
          sendJson(res, 404, { error: `no task #${rowId} in ${String(assistant.assistantRecord?.(id)?.name || id)}'s queue` });
          return true;
        }
        if (answer.refusal) {
          // A page asked from a `before` that is not a cursor: 400, with the sentence naming the shape a cursor has.
          sendJson(res, 400, { error: answer.refusal });
          return true;
        }
        sendJson(res, 200, answer);
      } catch (err) {
        const code = err && err.code === "assistant-unknown" ? 404 : 500;
        sendJson(res, code, { error: String((err && err.message) || err) });
      }
      return true;
    }

    if (req.method === "POST") {
      if (refuseWrite(req, res, config.token, authorised, sendJson)) {
        return true;
      }
      let body;
      try {
        body = await readBody(req);
      } catch (err) {
        sendJson(res, 400, { error: String((err && err.message) || err) });
        return true;
      }
      const payload = body && typeof body === "object" ? body : {};
      const action = String(payload.action || "").trim();
      if (!action) {
        sendJson(res, 400, { error: "an action is required: add, edit, note, steer, state, requeue, reassign, reorder, pipeline, pipeline-release or delete" });
        return true;
      }
      // STEER IS NOT A QUEUE WRITE (queue row 1332): it addresses the RUN a live job is carrying, through
      // `POST /v1/runs/{id}/steer`, and never a row or a thread. It is served here because this is the queue's own
      // door and the caller (the board's assistant, a script, the card) already names a thread and a queue owner, but
      // it does not go through `queueMutate`: nothing about a steer edits the queue file, and routing it through the
      // queue's mutations would invite exactly the fallback the row forbids (a steer that becomes a TO or a second
      // run). A refusal is answered with its own sentence, because the caller has to be able to show it verbatim.
      if (action === "steer") {
        const thread = String(payload.thread || "").trim();
        const jobId = String(payload.jobId || payload.id || "").trim();
        const by = String(payload.by || "reader").trim();
        const rowId = Number(payload.rowId) > 0 ? Number(payload.rowId) : null;
        try {
          const out = await steerLiveRun({ jobs: assistant.jobs, thread, jobId, text: payload.text ?? payload.input, by, rowId });
          if (!out || out.ok !== true) {
            // A refusal names what was refused and the way out; the status separates "there is no such run" from
            // "the gateway would not take it", which are different things for a caller to show.
            const reason = String((out && out.reason) || "");
            const status = ["no-thread", "job-unknown"].includes(reason) ? 404 : 409;
            sendJson(res, status, { ok: false, action: "steer", reason: (out && out.code) || "steer-refused", error: (out && out.error) || "the steer was refused" });
            return true;
          }
          // The row that asked for this run hears the same answer the caller does: a PENDING steer did not reach the
          // worker, and a row that read as "steered" would be the one thing the row forbids. Best effort, and the
          // steer itself has already happened, so a row that cannot be written is said in the answer rather than
          // turned into a failed steer.
          const queueOwner = String(payload.assistantId || id || "").trim();
          if (rowId && queueOwner) {
            try {
              const noted = assistant.queueMutate(queueOwner, "note", { id: rowId, detail: out.note, append: true }, { by });
              if (noted && noted.ok === false) out.rowNote = { ok: false, error: noted.error || "the row was not written" };
            } catch (err) {
              out.rowNote = { ok: false, error: String((err && err.message) || err) };
            }
          }
          sendJson(res, 200, { ...out, action: "steer", assistant: assistant.state() });
        } catch (err) {
          sendJson(res, 500, { ok: false, action: "steer", error: String((err && err.message) || err) });
        }
        return true;
      }
      // CONTINUE IN THIS TREE (queue row 1625) is NOT a queue write either: it CUTS a session, which is async, and the
      // row is written afterwards by the cut. It is served here because this is the queue's own door and the caller
      // already names the row; a refusal is answered with its own status so a caller can tell "that row is not capped"
      // (409) from "there is no such row" (404) from a bad request (400).
      if (action === "continue") {
        const by = String(payload.by || "reader").trim() || "reader";
        try {
          const out = await assistant.continueCappedRow(payload.assistantId || id, payload.id ?? payload.taskId, { by });
          if (!out || out.ok !== true) {
            sendJson(res, Number(out?.status) || 409, {
              ok: false,
              action: "continue",
              code: (out && out.code) || "continue-refused",
              error: (out && out.error) || "the continue was refused - nothing was cut",
              holder: (out && out.holder) || null,
            });
            return true;
          }
          sendJson(res, 200, { ...out, by });
        } catch (err) {
          sendJson(res, 500, { ok: false, action: "continue", error: String((err && err.message) || err) });
        }
        return true;
      }
      try {
        const out = assistant.queueMutate(payload.assistantId || id, action, payload, { by: payload.by || "reader" });
        if (!out || out.ok === false) {
          sendJson(res, 400, { error: (out && out.error) || "the queue change was refused" });
          return true;
        }
        sendJson(res, 200, { ...out, assistant: assistant.state() });
      } catch (err) {
        const code =
          err && err.code === "assistant-unknown"
            ? 404
            : err && err.code === "queue-write-failed"
              ? 500
              : err && /^(queue-state|queue-title|queue-owner|queue-hold|queue-order|queue-budget|queue-wave|queue-superseded|queue-deliverable|queue-readback|pipeline-bundle|pipeline-id|pipeline-stage|pipeline-clock)$/.test(String(err.code || ""))
                ? 400
                : 500;
        sendJson(res, code, { error: String((err && err.message) || err) });
      }
      return true;
    }

    sendJson(res, 405, { error: `${req.method} is not allowed on ${QUEUE_PATH}` });
    return true;
  };
}
