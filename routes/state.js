// The state read's prefix: /api/state, and /api/audit, the same read under its older name.
//
// Step 8 of docs/reports/module-map-2026-11-08.html (the 2026-11-07 page, re-rendered) moves one route prefix at a
// time out of server.js and mounts it from the PREFIX_MOUNTS table. routes/assistant-queue.js and
// routes/assistant-delete.js are the two rows already there; this is the third, and the first lifted out of
// server.js's own if-chain rather than out of a lib/ module.
//
// The block this file replaces was:
//
//   if (route === "/api/state" || route === "/api/audit") {
//     return sendJson(res, 200, snapshot());
//   }
//
// ...and the handler below is that block, verbatim. It tests no method, so every method on either path answers the
// same 200 with the same snapshot: the 405 that the queue's route carries is deliberately NOT introduced here,
// because the route answered every method before this cut and has to keep answering every method after it.
//
// The seam is `snapshot`, which closes over the store, the registry, the jobs, the assistants and the settings, so
// it stays in the composition root and travels in as a function. `sendJson` travels in beside it, exactly as the
// queue's and the delete control's handlers get theirs: this file defines no transport helper and imports no HTTP
// layer, so a test can drive the handler with a recorder.
//
// `/api/audit` shares no prefix with `/api/state`, so the mount table carries a row for each; both rows are handed
// this one handler instance, and the paths below are the only place the pair is spelled.
//
// THE RULES READ IS ASSISTANT-SCOPED HERE (queue row 1592). The standing rules are a PER-ASSISTANT list: an extra
// assistant carries its own copy on its record in assistants.json, and that record is what the board frame's
// `assistant.assistants[].rules` already answers (lib/assistant.js `assistantList`). The snapshot's own
// `assistant.rules` WAS the one list Assistant #1 keeps, so a reader that asked the state read "what are this
// assistant's rules" got #1's answer for every id and had to fetch the whole roster entry to find another one. The
// one read below fixes that on the ROUTE side rather than by a second copy of every list in the polled frame: the
// frame already carries each assistant's list once, so the answer is a SLICE of the frame the board polls, and the
// poll itself is untouched.
//
//   GET /api/state/rules?assistantId=<id>
//     -> 200 { asked, assistantId, found, name, label, rules, count, caps, briefing, roster, frameAt, source }
//        `rules` is the stored list VERBATIM - {id, text, at, by} plus whatever else the record carries (safety,
//        rewritten) - so it is the field shape the Notes tab already draws (public/assistant.js renderAssistantPad
//        reads `owner.rules` and draws `.text`, `.by`, `.safety`, `.rewritten`). `caps` is the store's own numbers,
//        imported rather than restated (lib/assistants.js RULE_MAX, lib/assistant/rules.js RULE_TEXT_MAX and the
//        briefing window's two). `briefing` is the twelve-seat window a turn is actually shown, from the same
//        lib/assistant/rules.js `briefingRules` the preamble uses, so a rule stored and not shown is visible here
//        as an id that is absent from it. `roster` names every assistant the frame carries, with its count.
//        No assistantId answers Assistant #1 - the same list `assistant.rules` carries - and says whose it is.
//     -> 404 an id that is not on the roster, with the roster named.
//     -> 405 any method but GET.
//     -> 503 while the boot pass is still running: the frame a mid-boot reader gets is the BOARD frame, which carries
//        no assistant pane at all, and building the panes for this read is the 1.2-2.5s the boot gate exists to avoid.
//
// READ ONLY: this route parses the frame `snapshotText` already answers, slices one assistant's list out of it and
// writes nothing - no store, no cache, no counter. It costs ONE JSON.parse per NEW frame (memoised by the frame's own
// bytes), never one per request, and nothing on the poll path pays it.

import { PRIMARY_ASSISTANT, RULE_MAX } from "../lib/assistants.js";
import { RULE_BRIEFING_CHARS, RULE_BRIEFING_MAX, RULE_TEXT_MAX, briefingRules } from "../lib/assistant/rules.js";

/** The path the board polls, and the row the mount table in server.js matches on. */
export const STATE_PATH = "/api/state";

/** The rules read, assistant-scoped (queue row 1592). A subpath of STATE_PATH, so the mount row that already owns
 *  /api/state answers it: the server's mount loop skips a row whose prefix the path does not start with, and this
 *  path does, so no second row in the mount table is needed for it. */
export const RULES_PATH = "/api/state/rules";

/** The read's older name. Its own row in the mount table, because it shares no prefix with STATE_PATH. */
export const AUDIT_PATH = "/api/audit";

// The board's own read: the projects, their rows, the settings the page draws them with, the tree list and the hosts
// - everything a section and a row need, and none of the panes (jobs, assistant, approvals, todos, collisions) the
// full snapshot carries. It is what the stream sends first and what the page can paint while the rest is built.
export const BOARD_PATH = "/api/board";

export function createStateRoutes({ snapshotText, boardText, sendJsonText, fullReady = null, stateFrame = null } = {}) {
  if (typeof snapshotText !== "function") {
    throw new Error("createStateRoutes needs snapshotText from the composition root");
  }
  if (typeof boardText !== "function") {
    throw new Error("createStateRoutes needs boardText from the composition root");
  }
  if (typeof sendJsonText !== "function") {
    throw new Error("createStateRoutes needs sendJsonText from the server's transport");
  }
  // THE TICK'S TWO PARAMETERS (queue row 1343), read off the URL the way the stream's attach reads `?shape=delta`:
  //
  //   ?seq=<n>      the sequence of the frame this client holds. Answered with the delta from n when the sequence
  //                 can name it exactly, and with the full frame when it cannot (a tab from before a restart, a
  //                 number this process never issued, or a drop the tombstone ring has forgotten).
  //   ?shape=full   ask for the full frame by name, whatever the client holds. This is the page's escape hatch: a
  //                 delta it could not apply leaves it with no baseline it trusts, and this is how it says so.
  //
  // No parameter, or a `stateFrame` the composition root did not hand over, is exactly the read this route always
  // answered: the whole snapshot. A reader that predates the sequence asks nothing and is served the full frame.
  const params = (req) => {
    const url = req && typeof req.url === "string" ? req.url : "";
    const at = url.indexOf("?");
    if (at === -1) return new URLSearchParams();
    return new URLSearchParams(url.slice(at + 1));
  };
  // ONE ASSISTANT'S LIST, SLICED OUT OF THE FRAME THE BOARD ALREADY POLLS (queue row 1592). The route reads and
  // writes neither: the answer below is a SLICE of a frame this route did not build.
  //
  // The memo is ONE entry, held by the frame's own TEXT: the string `snapshotText` answers is the same instance on a
  // cache hit (compared in O(1)) and a content compare on a rebuild (a memcmp, not a parse), so a repeat read of an
  // unchanged board never parses. A frame that moved parses once and replaces the entry whole, which is also what
  // keeps the roster's rule arrays pointing into ONE frame rather than accumulating.
  let frameSlice = { text: null, frameAt: null, roster: [], byId: new Map(), board: false, noRules: false };
  const sliceOf = (text) => {
    const body = typeof text === "string" ? text : String(text || "");
    if (frameSlice.text === body) return frameSlice;
    let frame = null;
    try {
      frame = JSON.parse(body);
    } catch {
      frameSlice = { text: body, frameAt: null, roster: [], byId: new Map(), board: false, noRules: false, bad: true };
      return frameSlice;
    }
    const frameAt = (frame && (frame.generatedAt || frame.at)) || null;
    const assistant = frame && typeof frame.assistant === "object" && frame.assistant ? frame.assistant : null;
    // The BOARD frame carries no assistant pane at all: the mid-boot reader's answer, and the reason this read says
    // 503 rather than "no rules".
    if (!assistant) {
      frameSlice = { text: body, frameAt, roster: [], byId: new Map(), board: true, noRules: false };
      return frameSlice;
    }
    const roster = [];
    const byId = new Map();
    for (const rec of Array.isArray(assistant.assistants) ? assistant.assistants : []) {
      if (!rec || !rec.id || !Array.isArray(rec.rules)) continue;
      const entry = { id: String(rec.id), name: String(rec.name || rec.id), label: String(rec.roleLabel || ""), rules: rec.rules };
      roster.push(entry);
      byId.set(entry.id, entry);
    }
    // A roster that answers no list is the frame CHANGING SHAPE under this read, not an assistant with no rules: said
    // out loud (503) so a slimmer frame can never read as "everyone's list is empty".
    const noRules = Array.isArray(assistant.assistants) && assistant.assistants.length > 0 && roster.length === 0;
    frameSlice = { text: body, frameAt, roster, byId, board: false, noRules };
    return frameSlice;
  };
  // The answer itself: one assistant's list, in the field shape the Notes tab draws, with the store's caps and the
  // twelve-seat window a turn is actually shown. Nothing here writes.
  const answerRules = (res, query) => {
    const asked = String(query.get("assistantId") || "").trim();
    const id = asked || PRIMARY_ASSISTANT;
    const frame = typeof fullReady === "function" && !fullReady() ? { board: true, frameAt: null } : sliceOf(snapshotText());
    if (frame.bad) {
      sendJsonText(res, 503, JSON.stringify({ error: `the panel's state frame could not be read, so ${RULES_PATH} has no answer yet`, retry: true }));
      return;
    }
    if (frame.board) {
      sendJsonText(
        res,
        503,
        JSON.stringify({
          error: `the panel is still building its first frame, and a mid-boot read answers the board frame, which carries no assistant pane: ask ${RULES_PATH} again once the boot pass is done`,
          retry: true,
          assistantId: id,
        }),
      );
      return;
    }
    if (frame.noRules) {
      sendJsonText(res, 503, JSON.stringify({ error: `the state frame carries the assistant roster but no rules list on it, so ${RULES_PATH} cannot answer which rules are whose`, retry: true, assistantId: id }));
      return;
    }
    const roster = frame.roster.map((e) => ({ id: e.id, name: e.name, label: e.label, count: e.rules.length }));
    const entry = frame.byId.get(id);
    if (!entry) {
      sendJsonText(
        res,
        404,
        JSON.stringify({ error: `${id} is not on this panel's roster, so it has no rules list: ${roster.map((r) => r.id).join(", ") || "the frame named none"}`, asked, assistantId: id, roster }),
      );
      return;
    }
    const window = briefingRules(entry.rules);
    const shown = Array.isArray(window.rules) ? window.rules : [];
    sendJsonText(
      res,
      200,
      JSON.stringify({
        asked,
        assistantId: entry.id,
        found: true,
        name: entry.name,
        label: entry.label,
        rules: entry.rules,
        count: entry.rules.length,
        caps: { max: RULE_MAX, textMax: RULE_TEXT_MAX, briefingMax: RULE_BRIEFING_MAX, briefingChars: RULE_BRIEFING_CHARS },
        briefing: { ids: shown.map((r) => r.id), count: shown.length, leftOut: Number(window.leftOut) || 0 },
        roster,
        frameAt: frame.frameAt,
        source: "GET /api/state (assistant.assistants[].rules)",
      }),
    );
  };
  return async function stateRoutes(req, res, route) {
    // The assistant-scoped rules read, before the state read's own match: `RULES_PATH` starts with `STATE_PATH`, and
    // the mount row that answers one answers both, so the split has to happen here.
    if (route === RULES_PATH) {
      if (req.method !== "GET") {
        sendJsonText(res, 405, JSON.stringify({ error: `${req.method} is not allowed on ${RULES_PATH}` }));
        return true;
      }
      answerRules(res, params(req));
      return true;
    }
    // The compact board read. Same headers and gzip path as the state read; the body is the smaller projection.
    if (route === BOARD_PATH) {
      sendJsonText(res, 200, boardText());
      return true;
    }
    if (route !== STATE_PATH && route !== AUDIT_PATH) return false;
    // The lifted block's own answer: one snapshot, status 200, sendJson's headers and gzip threshold. What used to
    // be `return sendJson(...)` is `sendJson(...); return true` because `true` is the mount table's contract: this
    // row answered, so the chain stops here. The bytes on the wire are the same either way - the string itself now
    // comes from the snapshot cache, so a poll of an unchanged board reuses the one built for the last reader.
    //
    // While the boot pass is still walking the fleet the answer is the BOARD frame, not the full snapshot: the boot
    // suppresses every row frame until it finishes (see the store's gate), so a reader mid-boot can use the board
    // and nothing else, and building the panes here cost 1.2-2.5s per poll on this loop. The boot's own
    // broadcastSnapshot() delivers the full read to every client the moment it finishes.
    const ready = typeof fullReady === "function" ? fullReady() : true;
    if (!ready) {
      sendJsonText(res, 200, boardText());
      return true;
    }
    if (typeof stateFrame === "function") {
      const query = params(req);
      const raw = query.get("seq");
      const asked = raw === null || String(raw).trim() === "" ? null : Number(raw);
      sendJsonText(
        res,
        200,
        stateFrame({ since: asked !== null && Number.isFinite(asked) ? asked : null, full: query.get("shape") === "full" }),
      );
      return true;
    }
    sendJsonText(res, 200, snapshotText());
    return true;
  };
}
