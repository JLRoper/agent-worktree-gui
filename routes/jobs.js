// The jobs prefix: GET /api/jobs and the ten writes beside it, lifted out of server.js's if-chain.
//
// Step 8 of docs/reports/module-map-2026-11-08.html moves one route prefix at a time into routes/, mounted from
// the PREFIX_MOUNTS table. routes/assistant-queue.js and routes/assistant-delete.js were the two rows cut out of
// lib/ modules; routes/state.js was the first lifted out of server.js's own chain, and this is the second: the
// eleven blocks below stood in that chain, and they stand here in the same order, with the same literals, the
// same status codes and the same body sentences.
//
//   GET  /api/jobs                  every card, the transport probe and the default cwd. READ-ONLY, not token-gated.
//   POST /api/jobs/cancel           {id} - stop a run (a request to the gateway; a bare boolean back).
//   POST /api/jobs/stop             {id} - END a run: the gateway is asked, the card is settled here either way,
//                                   its files are saved, its park is withdrawn and its tree is released. 404 for an
//                                   unknown id, 409 for one that has already settled - the answers `cancel` never gave.
//   POST /api/jobs/steer            {id, text, attachments?} - inject text at the run's next tool boundary.
//   POST /api/jobs/reattach         {id} - ask the gateway about ONE interrupted card and settle it.
//   POST /api/jobs/ask-complete     {id} - queue one ask for the board assistant.
//   POST /api/jobs/approve          {id, choice, requestId} - answer a parked run's approval.
//   POST /api/jobs/answer           {id, answer, requestId, fresh?} - answer a clarify prompt the run is blocked on.
//   POST /api/jobs/ask-owner        {id, requestId, action: "ask"|"back"} - hand a parked clarify card to the
//                                   assistant that owns the run (or the director, for an assistant's own card), or
//                                   take it back. Never an answer: the record and the wake only.
//   POST /api/jobs/attach           {thread, path|detach} - give a conversation a tree, or take one back.
//   POST /api/jobs/label            {thread, label} - a panel-side display name; the thread id stays the identity.
//   POST /api/jobs/clear            {thread?} - forget one conversation, or every finished one.
//   POST /api/jobs/artifact/delete  {key|path|url} - delete one recorded deliverable.
//
// The seam is the store and the four things that are the composition root's own: `jobs` owns every card and every
// transition, `config` carries the token, `assistant` answers ask-complete out of its own wake queue, `broadcast`
// repaints the board after attach and clear, and `gonePointers` reads the tree and PR a reattach has to name from
// the board's rows. All five travel in, so this file owns no state and no scheduler. The transport helpers travel
// in beside them, imported from lib/http/respond.js by the composition root rather than redefined here: this module
// imports no HTTP layer and defines none of sendJson, readBody or authorised, so a test can drive a route with a
// recorder and the wire bytes are the ones lib/http/respond.js writes.
//
// `jobsChanged` is the ONE path a job status change takes to the board (server.js `broadcastJobs`): it drops the
// cached snapshot text in the same breath as the frame, so a route here can never announce a settled card while
// /api/state still serves the running one. It defaults to `broadcast` only so a test can drive this file with the
// one seam it already had.
//
// Every path is an exact compare - the mount table's prefix test is only what decides whether this file is asked at
// all - and a path or method this file does not answer falls through (`return false`) to the rest of server.js's
// chain, which is where the unmatched method answered before the cut, so `POST /api/jobs` is still the chain's own
// 404 rather than a 405 invented here.

import path from "node:path";
import { stat, unlink } from "node:fs/promises";
import { gitIn } from "../lib/scan.js";
// THE PAGE THE JOBS READ SHIPS (queue row 1639). `isLiveJobStatus` is the store's own answer to "is this run still
// going", `UNKNOWN_JOB_STATUS` is the third state a card can be in (the panel owes the gateway an answer about it), and
// `JOB_TAIL` is the tail a card holds in the store: the read asks for all three from lib/jobs.js so the projection
// below cannot disagree with the card the store builds. The predicate reads the RECORD, because that is what `list`
// hands it - `unresolved` and `restoredPending` are the summary's names for these two facts, computed later.
import { isLiveJobStatus, JOB_TAIL, UNKNOWN_JOB_STATUS } from "../lib/jobs.js";
// The one answer to "may this run take a steer right now?", the same file the page loads as a classic script and
// lib/jobs.js imports for its own status guard (public/core/steerable.js, published on globalThis).
import "../public/core/steerable.js";

const { PARKED: STEER_PARKED, PAST_BOUNDARY: STEER_PAST_BOUNDARY, GONE: STEER_GONE } = globalThis.wtSteerable;

// THE CONSOLE TAIL IS PAGED ON THIS READ (queue row 1639). MEASURED: /api/jobs answered 2,050,368 bytes for 99 cards,
// `lines` was 548,447 of them (26.7 percent) and the only reader of this route in the page (public/board/
// queue-detail.js) keeps `thread`, `startedAt` and `status` from the card and draws none of its console. The shape is
// the queue read's own (row 1649): the OPEN SET always ships its whole tail - a live run's lines are what its card is
// doing now, and the panel's tools read them (tools/dogfood-chat.mjs, tools/pop-cmd) - and the ARCHIVE (every settled
// card) ships this page, with `lineCount` and `linesOmitted` stating the cut on the card itself. `?lines=<n>` raises
// the page for a caller that wants more, bounded at the store's own tail.
const JOBS_ARCHIVE_LINES = 8;

/** A card the read treats as still open: a live run, one the panel owes the gateway an answer about, or a restored
 *  card nobody has answered for yet. All three are drawn as "in flight" by the page, so their lines are shipped. */
function openCard(card) {
  return isLiveJobStatus(card?.status) || card?.status === UNKNOWN_JOB_STATUS || Boolean(card?.awaitingGateway);
}

/** The prefix every path below sits under, and the row the mount table in server.js matches on. */
export const JOBS_PATH = "/api/jobs";

/** The hand-off path: the reader pressing `Ask owner` on a parked clarify card, or taking it back. */
export const JOBS_ASK_OWNER_PATH = "/api/jobs/ask-owner";

export function createJobsRoutes({ jobs, config = {}, assistant, broadcast, jobsChanged = broadcast, gonePointers, sendJson, readBody, authorised, resolveAttach = null, treeList = null } = {}) {
  if (!jobs) throw new Error("createJobsRoutes needs the Jobs store");
  if (typeof sendJson !== "function" || typeof readBody !== "function" || typeof authorised !== "function") {
    throw new Error("createJobsRoutes needs sendJson, readBody and authorised from the server's transport");
  }
  if (typeof broadcast !== "function") throw new Error("createJobsRoutes needs broadcast from the composition root");
  if (typeof gonePointers !== "function") throw new Error("createJobsRoutes needs gonePointers from the composition root");
  if (!assistant) throw new Error("createJobsRoutes needs the Assistant instance");

  return async function jobsRoutes(req, res, route) {
    if (route === "/api/jobs" && req.method === "GET") {
      // A READ THAT DOES NOT WAIT ON THE GATEWAY, AND A LIST THAT IS ALREADY PLACED (queue row 1583).
      //
      // `await jobs.probe()` used to sit here, so the read a manager and every assistant wake on carried the gateway's
      // own round trip: measured on this host against a gateway answering in 1000 ms, the first read after a boot took
      // 1050 ms while the list itself was 12 ms. A bounce is exactly when the gateway is busy and exactly when this
      // route is asked, which is the worst second to spend. `transportForRead` answers with the record the store holds
      // and refreshes it off this request's turn, so `probing` can say a check is running.
      //
      // `treeList` rides beside the feed because the board's rows are what place a card: the store is seeded at boot
      // from the last successful scan (lib/tree-cache.js), so a waker gets the rows it needs from the ONE read it
      // already makes, each marked `cached` while it is still a placeholder, and the scan that lands replaces that row
      // in place (same project + path, so the same key - one row, never two). `treeList.cached` is the same flag
      // /api/state carries, so the page says the list is the cached one from either read.
      const { transport, probing } = jobs.transportForRead();
      // THE PAGE THIS ANSWER SHIPS (queue row 1639). `?lines=<n>` names the tail an ARCHIVED card carries; the open set
      // always carries the store's whole tail. A parameter that is not a whole number in 0..JOB_TAIL is a 400, not a
      // silent coercion: a typo must not quiet a card the caller meant to read.
      const params = new URL(String(req.url || "/api/jobs"), "http://127.0.0.1").searchParams;
      const asked = params.has("lines") ? String(params.get("lines")).trim() : null;
      let archive = JOBS_ARCHIVE_LINES;
      if (asked !== null && asked !== "") {
        // DIGITS ONLY, not `Number()`: `Number("0x10")` is 16 and `Number(" 4 ")` is 4, and either would quietly answer
        // a page nobody asked for. A whole number written with digits, or a 400.
        const n = /^\d+$/.test(asked) ? Number(asked) : NaN;
        if (!Number.isInteger(n) || n < 0 || n > JOB_TAIL) {
          sendJson(res, 400, { error: `lines is how many console lines a settled card ships - a whole number from 0 to ${JOB_TAIL}, not ${JSON.stringify(asked)}` });
          return true;
        }
        archive = n;
      }
      const list = jobs.list({ lines: (card) => (openCard(card) ? JOB_TAIL : archive) });
      // `bootedAt` rides beside the feed: the long-run watchdog needs the panel's own boot to tell a run it has
      // watched from a card it inherited, and a watchdog outside this process (tools/panel-watch.mjs) has no other
      // way to know it (queue row 1207).
      // `lines` states the page this answer served - the open set's tail, the archive's, and the parameter that asked -
      // so a caller can tell a cut answer from a short one without diffing two reads.
      const body = { jobs: list, transport, probing, lines: { open: JOB_TAIL, archived: archive, asked }, defaultCwd: config.defaultCwd, bootedAt: jobs.bootedAt || null };
      if (typeof treeList === "function") body.treeList = treeList();
      sendJson(res, 200, body);
      return true;
    }

    if (route === "/api/jobs/cancel" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req);
      sendJson(res, 200, { ok: jobs.cancel(String(body.id || "")) });
      return true;
    }

    // THE READER'S STOP. `cancel` above is a request to the gateway and a boolean back: it cannot say an id is
    // unknown, it cannot say a card has already settled, and a run the gateway has forgotten keeps its row running
    // after its stop answers 404. This verb ends the card HERE - the gateway is asked, the run's files are saved, its
    // park is withdrawn and its tree stops being held - and every answer is one fact: 404 unknown id, 409 already
    // settled, 400 a body this route cannot act on, 200 the settled card with the gateway's own answer beside it.
    if (route === "/api/jobs/stop" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const r = await jobs.endRun(String(body?.id ?? ""), { by: body?.by || "reader", why: body?.why || "" });
      const status = r.ok ? 200 : r.code === "unknown_job" ? 404 : r.code === "already_settled" ? 409 : 400;
      sendJson(res, status, r);
      return true;
    }

    // Steer a turn that is already running: the text is injected at the agent's next tool boundary,
    // so it can change course without ending the turn. 409 means it crossed the last boundary.
    if (route === "/api/jobs/steer" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req);
      const r = await jobs.steer(String(body.id || ""), body.text ?? body.input);
      // A steer lands inside the turn that is already running, so its documents belong to that turn's
      // card rather than to a new one.
      if (r.ok && Array.isArray(body.attachments) && body.attachments.length) jobs.addAttachments(String(body.id || ""), body.attachments);
      // One status per case, and the body's `reason` says which: 409 for a run that EXISTS and will not take a steer
      // right now (parked on an approval, or past its last tool boundary), 404 for a run the gateway no longer has
      // (the row has already been settled in this same answer), and 400 only for a request this route cannot act on
      // at all (no such card, no text, a card that is not running).
      const why = String(r.reason || "");
      const refused =
        why === STEER_PARKED ||
        why === STEER_PAST_BOUNDARY ||
        ["run_not_accepting_steer", "steer_not_accepted", "run_parked_on_approval"].includes(String(r.code || "")) ||
        Number(r.gatewayStatus) === 409;
      const status = r.ok ? 200 : why === STEER_GONE ? 404 : refused ? 409 : 400;
      sendJson(res, status, r);
      return true;
    }

    // The NOT-RUNNABLE chip's press: ask the gateway about ONE interrupted card's run and take the same decision
    // the boot reconcile takes (lib/jobs.js settleRestoredRun - one implementation, not two). The pointers are
    // looked up only here, because only this answer leaves the reader with nothing left to click: a run the gateway
    // has forgotten settles as interrupted, and the card has to name the tree the work is in and its PR.
    if (route === "/api/jobs/reattach" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req);
      const id = String(body?.id || "").trim();
      const r = await jobs.reattachNow(id, { pointers: gonePointers(id) });
      // 400 for a card this route cannot ask about at all (unknown, no run id, not interrupted), and for a gateway
      // that will not answer: the press is a question the panel understood and cannot settle, and the card keeps its
      // verdict. A decision always comes back as 200 with the card it left behind.
      sendJson(res, r.ok ? 200 : 400, r);
      return true;
    }

    // The press on a finished card's COMPLETE chip: queue ONE ask for the board assistant and send nothing to the
    // agent. It goes through the assistant's own wake queue - the path an alert handed over uses - and never through
    // /api/assistant/say, which starts a turn at once and would talk over a run already in flight. The answer carries
    // what the queue decided, so the chip can say the ask landed or say why it did not; a card this route cannot ask
    // about (unknown, or no longer `done`) is a 400 with the reason.
    if (route === "/api/jobs/ask-complete" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req);
      try {
        sendJson(res, 200, assistant.askAboutComplete(String(body?.id || "").trim()));
      } catch (e) {
        sendJson(res, 400, { error: String((e && e.message) || e), ok: false });
      }
      return true;
    }

    // Answer a parked run's approval. The gateway validates the choice a second time, so a stale
    // card cannot widen what the host allows.
    if (route === "/api/jobs/approve" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req);
      const r = await jobs.approve(String(body.id || ""), body.choice, body.requestId ?? body.request_id);
      // 409 for "there is nothing to answer any more" - the gateway's own verdict on a prompt it has let go, and
      // the panel's on one whose window closed (`gone`), so a client can tell it from a malformed request.
      // `answer_in_flight` is a conflict too: the first press owns the answer, and this one changed nothing.
      sendJson(res, r.ok ? 200 : r.gone || r.code === "approval_not_pending" || r.code === "answer_in_flight" ? 409 : 400, r);
      return true;
    }

    // Answer a question the agent's `clarify` tool is blocked on. Same fence as an approval: the
    // gateway re-validates the prompt id against the run's pending controls and its execution
    // generation, so a stale card cannot answer a question that has already been settled.
    //
    // WHERE the answer lands is the panel's decision, not the page's (lib/clarify-answer.js): the default is the
    // thread that ASKED - the parked run takes it when it is still there, and a reply on that same thread when it
    // has ended, which continues the session with the context it already holds. `fresh: true` is the manager's
    // explicit gear change and mints a new session in the same tree; it is never the default. The composition
    // root's assistant owns that choice, so a route built without one keeps the plain parked-run answer.
    if (route === "/api/jobs/answer" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req);
      const id = String(body.id || "");
      const requestId = body.requestId ?? body.request_id;
      let r;
      if (typeof assistant.deliverClarifyAnswer === "function") {
        try {
          r = await assistant.deliverClarifyAnswer(id, body.answer, { requestId, fresh: body.fresh === true, by: body.by || "reader" });
        } catch (e) {
          // A fresh session the tree refuses (a released tree, a tree a live run holds) is a refusal with a
          // reason the reader can act on, never a 500.
          r = { ok: false, error: String((e && e.message) || e), code: (e && e.code) || null };
        }
      } else {
        r = await jobs.answerQuestion(id, body.answer, requestId);
      }
      // `answer_in_flight` is the single-flight fence refusing a second press for a question the first one is
      // already answering: a conflict, not a malformed body.
      sendJson(res, r.ok ? 200 : r.code === "approval_not_pending" || r.code === "answer_in_flight" || r.code === "thread_busy" ? 409 : 400, r);
      return true;
    }

    // HAND THE CARD TO ITS OWNER. The reader's press, never an answer: this route writes the hand-off record and wakes
    // the owner, and it never posts an answer for the card. `action: "back"` is the reader taking it back, which is the
    // one write here that does not need the assistant at all. The reader's own answer route above stays open for the
    // whole wait, so this control cannot strand a card behind an assistant that does not answer.
    //
    // Who the owner is, and why: `Assistant.clarifyOwnerFor` (the run's assistant, or the director for an assistant's
    // own card). A refused wake is a 400 with the reason, and the card goes back to `ready` rather than claiming a
    // wait that never started.
    if ((route === JOBS_ASK_OWNER_PATH || route === "/api/jobs/ask-owner") && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req);
      const id = String(body.id || "");
      const requestId = body.requestId ?? body.request_id;
      const action = String(body.action || "ask").trim().toLowerCase();
      let r;
      if (action === "back") {
        r = typeof jobs.returnOwnerAsk === "function"
          ? jobs.returnOwnerAsk(id, { by: body.by || "reader", why: String(body.why || "") })
          : { ok: false, error: "this panel cannot take a card back from an owner" };
      } else if (typeof assistant.handClarifyToOwner === "function") {
        try {
          r = await assistant.handClarifyToOwner(id, { requestId, by: body.by || "reader" });
        } catch (e) {
          r = { ok: false, error: String((e && e.message) || e), code: (e && e.code) || null };
        }
      } else {
        r = { ok: false, error: "this panel has no assistant to ask" };
      }
      sendJson(
        res,
        r.ok ? 200 : r.code === "question_gone" || r.code === "answer_in_flight" || r.code === "not_asked" ? 409 : 400,
        r,
      );
      return true;
    }

    if (route === "/api/jobs/attach" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req);
      const thread = String(body.thread || "").trim();
      let target = String(body.path || "").trim();
      if (!thread) {
        sendJson(res, 400, { error: "thread is required" });
        return true;
      }
      const job = jobs.firstOfThread(thread);
      if (!job) {
        sendJson(res, 404, { error: `unknown thread: ${thread}` });
        return true;
      }
      // detach: the agent goes back to the unattached workspace.
      if (body.detach === true || !target) {
        const r = jobs.setOwner(thread, null);
        jobsChanged();
        sendJson(res, 200, { ok: true, ownerPath: null, turns: r.turns, jobs: jobs.list() });
        return true;
      }
      // THE PARENT-ROW RULE. A run sitting in `.worktrees/<name>` may not be filed on the checkout that CONTAINS
      // that tree: the fallback that did so is what put job 24695761 on the main row. The composition root answers
      // ({ok:false} = the row is missing and the press is refused; a different path = the real tree, whose row it
      // created or claimed). A panel built without one keeps the plain behaviour, and a reader's re-point at any
      // OTHER tree is theirs.
      const asked = target;
      let redirectedFrom = null;
      if (typeof resolveAttach === "function") {
        const answer = await resolveAttach({ job, path: target });
        if (!answer.ok) {
          sendJson(res, 409, { ok: false, error: answer.error, asked, rowMissing: true, cwd: job.cwd || null });
          return true;
        }
        if (answer.path && answer.path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() !== asked.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()) {
          redirectedFrom = asked;
          target = answer.path;
        }
      }
      try {
        if (!(await stat(target)).isDirectory()) {
          sendJson(res, 400, { error: `${target} is not a directory` });
          return true;
        }
      } catch {
        sendJson(res, 400, { error: `${target} does not exist` });
        return true;
      }
      // Only a real worktree can own an agent, and only at its root - a subdirectory or a plain
      // folder would file the agent somewhere no row can ever show.
      const isWt = await gitIn(target, ["rev-parse", "--is-inside-work-tree"]);
      const top = await gitIn(target, ["rev-parse", "--show-toplevel"]);
      const normTarget = path.resolve(target).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
      const normTop = String(top.out || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
      if (!isWt.ok || isWt.out !== "true" || normTop !== normTarget) {
        sendJson(res, 400, { error: `${target} is not the root of a git worktree` });
        return true;
      }
      const r = jobs.setOwner(thread, target);
      jobsChanged();
      sendJson(res, 200, { ok: true, ownerPath: r.ownerPath, asked, redirectedFrom, turns: r.turns, jobs: jobs.list() });
      return true;
    }

    if (route === "/api/jobs/label" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const thread = String(body.thread || "").trim();
      if (!thread) {
        sendJson(res, 400, { error: "thread is required" });
        return true;
      }
      if (!jobs.firstOfThread(thread)) {
        sendJson(res, 404, { error: `unknown thread: ${thread}` });
        return true;
      }
      // A panel-side display name only. The Hermes thread id stays the identity (it is what resumes
      // the session), so renaming can never orphan a conversation.
      const label = jobs.setLabel(thread, body.label);
      if (!label.ok) {
        sendJson(res, 400, { error: label.error });
        return true;
      }
      sendJson(res, 200, { ok: true, thread, label: label.label, jobs: jobs.list() });
      return true;
    }

    if (route === "/api/jobs/clear" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const thread = String(body.thread || "").trim();
      if (thread) {
        // Forget one conversation only. Refused while it is working: cancelling is a deliberate,
        // separate action, and a "clear" that silently killed a turn would be a trap.
        const r = jobs.clearThread(thread);
        if (!r.ok) {
          // A card the run ledger still holds is a run the gateway may be executing (queue row 1265): the panel has
          // not asked yet, so the refusal says that rather than claiming a turn is running.
          const error = r.running > 0
            ? `a turn is still running in this agent - cancel it first`
            : `this agent's run is still held by the gateway (no answer yet) - stop it at its gateway first`;
          sendJson(res, 409, { error, running: r.running, held: r.held || 0 });
          return true;
        }
        jobsChanged();
        sendJson(res, 200, { ok: true, removed: r.removed, jobs: jobs.list() });
        return true;
      }
      jobs.clearFinished();
      jobsChanged();
      sendJson(res, 200, { ok: true, jobs: jobs.list() });
      return true;
    }

    // Delete a deliverable. The confirmation lives in the UI; this only acts on a path or URL the panel
    // itself recorded, so a stray string from the page can never delete an arbitrary file.
    if (route === "/api/jobs/artifact/delete" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const key = String(body.key || body.path || body.url || "").trim();
      const hit = jobs.findArtifact(key);
      if (!hit) {
        sendJson(res, 404, { error: `not a recorded deliverable: ${key}` });
        return true;
      }
      let removedFile = false;
      if (hit.artifact.kind !== "url" && hit.artifact.path) {
        try {
          await unlink(hit.artifact.path);
          removedFile = true;
        } catch (e) {
          // Already gone is the same outcome for the reader; anything else is worth reporting.
          if (e.code !== "ENOENT") {
            sendJson(res, 500, { error: String((e && e.message) || e) });
            return true;
          }
        }
      }
      jobs.removeArtifact(hit.job, key);
      sendJson(res, 200, { ok: true, removedFile, kind: hit.artifact.kind || "file" });
      return true;
    }

    return false;
  };
}