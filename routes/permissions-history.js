import { permissionReaskQuoteCheck, permissionReaskText } from "../lib/permissions-history.js";
import { refuseWrite } from "../lib/http/transport.js";

// The header's Permissions popup: every permission request this panel has held, newest first, with the live ones the
// popup may answer and the honest total beside the page of rows. The store is
// lib/permissions-history.js; the live queue is EVERY feed a person can answer - the CLI approval transport
// (lib/approvals.js), the approvals RUNS are parked on (lib/jobs.js, bridged by lib/run-permissions.js), and the
// cards the panel's own permission box parked (lib/remote-writes.js: a push from a local-only tree, a new turnover
// branch, a merge, an initiative move). This adapter owns only the wire shape.
//
//   GET /api/permissions/history?limit=50
//     -> { at, entries, pending, total, outstanding, kept, cap }
//
//   POST /api/permissions/reask           { seq }
//     -> 202 { ok, thread, job, reask, text }  or a refusal with its own readable sentence
//
// `entries` is the store's own records: one per request, open, answered or expired, with the exact request text, the
// choices the host allowed, the run and thread the request belongs to, the choice a person pressed (or the reason it
// expired), and when each of those happened. `pending` is the requests the panel can answer RIGHT NOW - the live
// Approvals queue, filtered to those whose window has not closed - decorated with the same names as the rows, so the
// popup's answer control and the history it draws agree about one request.
//
// `outstanding` is the header button's count: the number of live requests on BOTH feeds, never the number of stored
// rows. A request past its deadline is not counted even while the Approvals sweep has not yet removed it (the sweep
// runs every 5 s), because the gateway has already denied it and a button offering it would send the reader to a
// refusal. A run's own approval was the half this count used to miss: it never reaches the transport, so the button
// read zero while a live card counted down on the board (measured 2026-11-26).
//
// `limit` is the RENDER cap the page asks for, never a filter on the total: `total` always counts what the store
// holds, so "showing 50 of 137" cannot become a silent truncation. With no limit every kept row is returned (the
// store's own PERMISSIONS_HISTORY_KEEP is the only bound).
//
// The read is deliberately outside the state snapshot, exactly like the Clarify history: the snapshot is polled every
// tick by every open page and this list changes only when a request arrives or ends, so the popup fetches it when it
// opens (and on a slow tick while it is open) rather than making every board poll carry a growing list.
//
// A ROW IS SETTLED HERE WHERE THE PROCESS CAN PROVE IT. An open row whose request is no longer in the live queue is
// expired by this read (a deadline that passed reads "timed out", anything else reads "the gateway no longer holds
// it"), which is what makes the list honest after a panel restart: the store survives, and a request the restarted
// process cannot answer stops looking answerable. This route NEVER answers a request: the only answer path is
// POST /api/approvals/answer, pressed by a person.
//
// ---- the RE-ASK, and the order its guards are decided in ---------------------------------------------------------
//
// An EXPIRED row carries one button: a permission nobody answered, whose turn is over, is the one case where the
// reader can usefully say "ask me again". Pressing it posts ONE turn into the session that asked, built from the
// STORED request (never from the popup's display line), and records the press on the store. Each guard is its own
// refusal with its own sentence:
//
//   1. the panel keeps a history       404 - no store, so there is nothing to quote.
//   2. the record exists               404 - the request fell off the store's cap.
//   3. it is CLOSED                    400 - a request still waiting is answered by its choices, and one a person
//                                      answered has nothing to re-ask; both say so in their own words.
//   4. the body quotes the record      400/500 - a row from an old build that kept no request text cannot be quoted.
//   5. it was not already re-asked     409 - the durable record, and the in-flight claim for two presses that arrive
//                                      together. This is the one-send-per-request rule.
//   6. the thread is free              409 - a live run on the asking thread is the standing two-runs-in-one-thread
//                                      failure, so nothing is sent; the sentence names the running turn.
//   7. the session is still here       404 - a deleted agent (or a request that names no thread) is NAMED, never sent
//                                      into nothing.
//
// Only after all seven does the injected `sendReask` run - the composition root's own thread-send path - so this
// module starts no turn by a second route.

/** The one path this prefix answers, and the row the mount table in server.js matches on. */
export const PERMISSIONS_HISTORY_PATH = "/api/permissions/history";
export const PERMISSIONS_REASK_PATH = "/api/permissions/reask";

const oneLine = (s, n = 400) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// "moments ago", "2m ago", "3h ago" - the same shape the clarify popup's own refusals use, so an already-re-asked row
// reads as a span rather than a timestamp.
const ageOf = (iso, now = Date.now()) => {
  const at = Date.parse(String(iso || ""));
  if (!Number.isFinite(at)) return "";
  const ms = Math.max(0, now - at);
  const min = 60_000;
  if (ms < min) return "moments ago";
  if (ms < 60 * min) return `${Math.max(1, Math.round(ms / min))}m ago`;
  if (ms < 24 * 60 * min) return `${Math.round(ms / (60 * min))}h ago`;
  return `${Math.round(ms / (24 * 60 * min))}d ago`;
};

export function createPermissionsHistoryRoutes({
  approvals,
  // The run-mirrored half: a function returning the approvals a run is parked on right now (lib/run-permissions.js).
  // Optional, so a caller that only has the transport still works.
  runApprovals = null,
  // …and the cards the panel's own permission box parked (lib/remote-writes.js `list`): a push from a local-only
  // tree, a new turnover branch, a merge, an initiative move. Same shape, `allowed` instead of `choices`.
  cardApprovals = null,
  permissions,
  describe = null,
  nameForAssistant = null,
  // The re-ask's four: the job store the thread guards read, the composition root's own send, the body reader and the
  // token check every other write route uses. A build without them refuses the write with 501 rather than half-sending.
  jobs = null,
  sendReask = null,
  readBody = null,
  authorised = null,
  config = {},
  sendJson,
  now = () => Date.now(),
} = {}) {
  if (!permissions) throw new Error("createPermissionsHistoryRoutes needs the PermissionsHistory store");
  if (typeof sendJson !== "function") throw new Error("createPermissionsHistoryRoutes needs sendJson from the server's transport");
  const where = typeof describe === "function" ? describe : () => ({});
  const nameFor = typeof nameForAssistant === "function" ? nameForAssistant : () => null;
  const runsLive = typeof runApprovals === "function" ? runApprovals : () => [];
  const cardsLive = typeof cardApprovals === "function" ? cardApprovals : () => [];

  // One line per press for the panel's log: the request and the turn the re-ask was asked in, so a reader can find
  // the send after the popup has moved on.
  const journal = (line) => {
    try {
      if (jobs && typeof jobs.onLog === "function") jobs.onLog(`permissions re-ask: ${line}`);
    } catch {
      /* a log that refuses must not fail the press it describes */
    }
  };

  // The one write this prefix owns. The guards run in the order the header documents; every refusal releases the
  // in-flight claim so a later press is judged afresh, and only an accepted send writes the record that closes the
  // request to further presses.
  async function reask(req, res) {
    if (typeof sendReask !== "function" || typeof readBody !== "function") {
      sendJson(res, 501, { error: "this build has no permissions re-ask sender wired, so nothing was sent" });
      return true;
    }
    if (typeof authorised === "function" && refuseWrite(req, res, config.token, authorised, sendJson)) {
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const seq = Number(body?.seq);
    // ---- 1. the panel keeps a history --------------------------------------------------------------------------
    if (!permissions || permissions.count() === 0) {
      sendJson(res, 404, {
        error: "this panel keeps no permission history, so there is nothing to re-ask",
        code: "no_history",
      });
      return true;
    }
    // ---- 2. the record -----------------------------------------------------------------------------------------
    const all = permissions.list().entries;
    let entry = Number.isFinite(seq) && seq > 0 ? all.find((e) => Number(e.seq) === seq) || null : null;
    if (!entry && body?.key) entry = permissions.find(String(body.key));
    if (!entry) {
      sendJson(res, 404, {
        error: "that permission request is no longer in the permissions history, so there is nothing to quote and nothing was sent",
        code: "no_record",
      });
      return true;
    }
    // ---- 3. it is CLOSED ---------------------------------------------------------------------------------------
    const state = String(entry.status || "").trim();
    if (state === "open") {
      sendJson(res, 400, {
        error: "that permission request is still waiting on the card, so there is nothing to re-ask - answer its choices, or let its window close",
        code: "still_open",
      });
      return true;
    }
    if (state === "answered") {
      sendJson(res, 400, {
        error: `a choice was pressed for that permission request (${String(entry.choice || "an answer")}), so there is nothing to re-ask`,
        code: "answered",
      });
      return true;
    }
    if (state !== "expired") {
      sendJson(res, 400, {
        error: "that permission request has not expired, so there is nothing to re-ask",
        code: "not_closed",
      });
      return true;
    }
    // ---- 4. the body quotes the record -------------------------------------------------------------------------
    const text = permissionReaskText(entry);
    const quote = permissionReaskQuoteCheck(entry, text);
    if (!text || !quote.ok) {
      sendJson(res, 400, {
        error: `that permission request was stored without a usable quote${quote.missing.length ? ` (missing ${quote.missing.join(", ")})` : ""}, so nothing was sent`,
        code: "no_request",
      });
      return true;
    }
    // ---- 5. one send per request -------------------------------------------------------------------------------
    const claim = permissions.beginReask(entry);
    if (!claim.ok) {
      sendJson(res, 409, {
        ok: false,
        already: true,
        code: "already_reasked",
        error: claim.reask
          ? `that permission request was already re-asked${claim.reask.at ? ` ${ageOf(claim.reask.at, now())}` : ""}${claim.reask.jobId ? ` (in turn ${claim.reask.jobId})` : ""}, so nothing was sent again`
          : String(claim.why || "a re-ask of that permission request is already being sent"),
        reask: claim.reask || null,
      });
      return true;
    }
    const thread = String(entry.thread || "").trim();
    // ---- 6. the thread is free ---------------------------------------------------------------------------------
    const hold = jobs && typeof jobs.busyFor === "function" ? jobs.busyFor(thread) : { held: false };
    if (hold.held) {
      permissions.abandonReask(entry);
      const who = (Array.isArray(hold.by) ? hold.by : [])
        .map((b) => `${b?.id || ""}${b?.status ? ` ${b.status}` : ""}`.trim())
        .filter(Boolean)
        .join(", ");
      sendJson(res, 409, {
        error: `a run is live${thread ? ` on ${thread}` : ""}${who ? ` (turn ${who})` : ""}, so the re-ask was not sent - press it again when that turn ends`,
        code: "thread_busy",
        thread: thread || null,
      });
      return true;
    }
    // ---- 7. the session is still here --------------------------------------------------------------------------
    const here = !thread ? false : jobs && typeof jobs.firstOfThread === "function" ? Boolean(jobs.firstOfThread(thread)) : false;
    if (!here) {
      permissions.abandonReask(entry);
      sendJson(res, 404, {
        error: thread
          ? `the session that asked "${thread}" is no longer on this board, so the re-ask was not sent`
          : "that permission request names no thread, so there is no session to send the re-ask to",
        code: "unknown_thread",
        thread: thread || null,
      });
      return true;
    }
    // ---- the send ----------------------------------------------------------------------------------------------
    let out;
    try {
      out = await sendReask({ entry, text, thread });
    } catch (e) {
      out = { ok: false, error: String((e && e.message) || e), code: (e && e.code) || null };
    }
    if (!out || out.ok !== true) {
      permissions.abandonReask(entry);
      const code = String(out?.code || "");
      const status =
        Number(out?.status) >= 400
          ? Number(out.status)
          : ["thread_busy", "tree_busy", "tree_released"].includes(code)
            ? 409
            : code === "unknown_thread"
              ? 404
              : 502;
      sendJson(res, status, {
        ok: false,
        code: code || null,
        thread,
        error: String(out?.error || "the panel could not send the re-ask"),
      });
      return true;
    }
    const reaskRecord = permissions.finishReask(entry, {
      at: out.at || null,
      by: "reader",
      jobId: out.job?.id || null,
      thread,
      text,
    });
    journal(`${thread}: re-asked "${oneLine(entry.command, 80)}" in turn ${out.job?.id || "?"}`);
    sendJson(res, 202, { ok: true, thread, job: out.job || null, reask: reaskRecord, text });
    return true;
  }

  return async function permissionsHistoryRoutes(req, res, route, url) {
    if (route === PERMISSIONS_REASK_PATH) {
      if (req.method !== "POST") {
        sendJson(res, 405, { error: "only POST" });
        return true;
      }
      return reask(req, res);
    }
    if (route !== PERMISSIONS_HISTORY_PATH) return false;
    if (req.method !== "GET") {
      sendJson(res, 405, { error: "only GET" });
      return true;
    }
    const params = url?.searchParams || new URL(req.url || "/", "http://127.0.0.1").searchParams;
    const raw = Number(params.get("limit"));
    const limit = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null;
    const clock = Number(now()) || Date.now();

    // The live queue, and only what can still be answered. A request whose window has closed is not live even while
    // the sweep has not run yet: the gateway denies at that instant, so offering it would be offering a refusal.
    let live = [];
    try {
      live = typeof approvals?.list === "function" ? approvals.list() : [];
    } catch {
      live = [];
    }
    // ...and the run-mirrored half. An approval a RUN is parked on is drawn from the job's own record and was never
    // presented to the CLI transport, so `approvals.list()` cannot carry it. Both feeds are requests a person can
    // answer right now, so ONE list is built from both, deduped by the id the answer route addresses: when the same
    // request somehow reached both doors the transport's row wins, because it carries the host's own text and surface.
    let mirrored = [];
    try {
      mirrored = runsLive();
    } catch {
      mirrored = [];
    }
    // …and the panel's own cards. A card parked by the permission box is a request a person can answer right now just
    // as much as a gateway approval is, and its `resume` is what makes the answer do something; leaving it out is what
    // kept the button at zero while the box counted down on the board.
    let cards = [];
    try {
      cards = cardsLive();
    } catch {
      cards = [];
    }
    const seenLive = new Set();
    const liveIn = [];
    for (const r of [...(Array.isArray(live) ? live : []), ...(Array.isArray(mirrored) ? mirrored : []), ...(Array.isArray(cards) ? cards : [])]) {
      const id = String(r?.id || "").trim();
      if (!id || seenLive.has(id)) continue;
      seenLive.add(id);
      liveIn.push(r);
    }
    const openIds = new Set();
    const liveRows = [];
    for (const r of liveIn) {
      const id = String(r?.id || "").trim();
      if (!id) continue;
      const deadline = Number(r.deadline) || 0;
      if (deadline && clock >= deadline) continue;
      openIds.add(id);
      const stored = permissions.find(id) || null;
      const who = where(String(r.thread || stored?.thread || ""));
      const row = {
        id,
        requestId: id,
        command: String(r.command ?? stored?.command ?? ""),
        policy: oneLine(r.description || r.policy || stored?.policy || "", 240),
        patternKey: String(r.patternKey || stored?.patternKey || ""),
        choices: (Array.isArray(r.allowed) && r.allowed.length ? r.allowed : stored?.choices || ["once", "deny"]).map((c) => String(c)),
        timeoutSeconds: Number(r.timeoutSeconds) || stored?.timeoutSeconds || null,
        deadline: deadline || stored?.deadline || null,
        // An orphaned ask is drawn as its own state on every surface: the popup offers no choice for a request
        // whose asker stopped collecting answers.
        orphaned: r.orphaned === true,
        receivedAt: r.receivedAt || stored?.askedAt || null,
        surface: String(r.surface || stored?.surface || ""),
        thread: String(r.thread || stored?.thread || "") || null,
        agent: oneLine(stored?.agent || who.agent || r.thread || r.surface || "an agent", 120),
        jobId: stored?.jobId || who.jobId || null,
        runId: stored?.runId || who.runId || null,
        tree: stored?.tree || who.tree || "",
        treePath: stored?.treePath || who.treePath || "",
        project: stored?.project || who.project || "",
        assistantId: stored?.assistantId || who.assistantId || null,
        assistantName: stored?.assistantName || who.assistantName || "",
      };
      const assistantId = row.assistantId ? String(row.assistantId) : null;
      const current = assistantId ? nameFor(assistantId) : null;
      if (current) row.assistantName = String(current);
      liveRows.push(row);
    }

    // Settle what the process can prove: an open row with no live request behind it. This is also the restart path -
    // a restarted panel holds nothing, so a request from before it reads expired rather than answerable.
    permissions.reconcile(openIds, { at: clock });

    const out = permissions.list({ limit });
    const rename = (row) => {
      const id = row.assistantId ? String(row.assistantId) : null;
      const current = id ? nameFor(id) : null;
      return current && current !== row.assistantName ? { ...row, assistantName: String(current) } : row;
    };
    liveRows.sort((a, b) => (Number(a.deadline) || Infinity) - (Number(b.deadline) || Infinity));
    sendJson(
      res,
      200,
      {
        at: new Date(clock).toISOString(),
        entries: out.entries.map(rename),
        pending: liveRows,
        total: out.total,
        outstanding: liveRows.length,
        kept: out.kept,
        cap: out.cap,
      },
      { etag: true, etagOmit: ["at"] },
    );
    return true;
  };
}
