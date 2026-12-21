// WHAT A SETTLED RUN CAN SAY ABOUT ITS TREE'S INITIATIVE ATTACHMENT (queue row 1453).
//
// WHY A RUN HAS TO SAY ANYTHING AT ALL. A worker attaches its tree to an initiative with one POST
// /api/initiatives/move as its last act. The route answers 200 when the membership is written, 202 when the reader's
// tier put the question in a panel's dock, and the connection simply fails when the panel the worker was posting to
// is gone. None of that was in the completion payload, so a run that filed its tree and a run whose attach landed in
// a dock nobody looked at read exactly the same, and the reader had to go and check the map to tell them apart.
// Measured on 2026-12-21: the panel at 7397 stopped answering mid-run, the worker's add went to the surviving
// instance at 7391 and came back 202, and its completion said nothing about it.
//
// THE THREE WORDS, and what each one is MEASURED from - never guessed:
//
//   applied        the tree IS in the initiative store (lib/initiatives.js `forTree`), and the attachment's own
//                  `by`/`at` are quoted beside it. That store is a file shared by every panel instance, so this is
//                  the one fact a settle can state without knowing which port answered the POST.
//   queued on <n>  an ADD question naming THIS tree is parked in a permission dock. `<n>` is the port of the panel
//                  whose dock holds it: this panel's own `pending` map first, and then the durable permissions
//                  history, which is the only record left when the panel that took the ask is not the panel that
//                  settled the run - the split-instance case this row is about. A history row quotes no port: the
//                  file carries none, and an invented one would send the reader to the wrong window.
//   not attempted  neither, and the row says so instead of saying nothing. `why` names the nearest thing that did
//                  happen - a question answered deny, one that expired unanswered - so a reader can tell a filing
//                  nobody tried from one that was tried and refused.
//
// IT CHANGES NOTHING AND RETRIES NOTHING. A 202 was a question the reader's own tier asked for; attaching from the
// settle would be the panel taking the decision that setting reserved for the reader. This module only reports, so a
// healthy single-instance panel behaves exactly as it did - the payload gains one field, and no store is written.
import { normTreePath } from "./initiatives.js";

// The three states the payload may carry. Kept as a list so a reader (and a test) can say what the vocabulary is.
export const INITIATIVE_ATTACH_STATES = ["applied", "queued", "not attempted"];

const clean = (v) => String(v ?? "").trim();

const iso = (v) => {
  const t = v ? Date.parse(String(v)) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

const oneLine = (s, n = 140) => {
  const t = clean(s).replace(/\s+/g, " ");
  return t.length > n ? `${t.slice(0, n - 3)}...` : t;
};

const portOf = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

// `initiative-move:<initiative>:<add|remove>:<tree>` is the dedupe key lib/initiative-attach.js parks a move under:
// the one place a queued question spells out WHICH initiative it is about and which way it moves the tree. A record
// written by something else falls back to the command's own first word - `add <path> to initiative "<title>"` - which
// is the sentence that helper writes and the only place a stored row keeps the title rather than the id.
function moveOf(rec) {
  const m = /^initiative-move:([^:]+):(add|remove):/i.exec(clean(rec?.dedupeKey));
  const cmd = /^(add|remove)\s.*\s(?:to|from)\sinitiative\s+"?([^"]*)"?/i.exec(clean(rec?.command));
  const title = cmd ? clean(cmd[2]) : "";
  if (m) return { initiative: m[1], verb: m[2].toLowerCase(), title: title || clean(rec?.title) };
  return cmd ? { initiative: "", verb: cmd[1].toLowerCase(), title } : null;
}

// An initiative's title, off the store, for a card that names the piece of work rather than its id.
function titleOf(initiatives, id) {
  const key = clean(id);
  if (!key || !initiatives || typeof initiatives.initiativeById !== "function") return "";
  try {
    return clean(initiatives.initiativeById(key)?.title);
  } catch {
    return "";
  }
}

// The pending questions this panel is holding, whatever store shape it has. A store that will not iterate is no
// evidence of anything, so it reads as "nothing parked here" rather than throwing into a settle.
function pendingOf(remoteWrites) {
  const out = [];
  const map = remoteWrites && remoteWrites.pending;
  if (!map || typeof map.values !== "function") return out;
  try {
    for (const rec of map.values()) if (rec && typeof rec === "object") out.push(rec);
  } catch {
    return out;
  }
  return out;
}

// The durable history's newest rows, bounded. The second source for a queued ask: a panel that settled a run it did
// not itself take the ask on can still see the question in this file. Bounded because it is a best-effort read on a
// settle, and the row that matters is the newest one for this tree.
const HISTORY_ROWS = 80;

function historyRowsOf(permissionsHistory) {
  if (!permissionsHistory || typeof permissionsHistory.list !== "function") return [];
  try {
    const read = permissionsHistory.list({ limit: HISTORY_ROWS });
    return Array.isArray(read?.entries) ? read.entries : [];
  } catch {
    return [];
  }
}

// A history row about attaching THIS tree, from its command text: `add <path> to initiative "<title>"` is the
// sentence lib/initiative-attach.js builds, and it is the only place the verb and the subject meet.
function isMoveRow(row, key) {
  if (normTreePath(row?.treePath) !== key) return false;
  return /^(add|remove)\s.*\s(to|from)\sinitiative\s/i.test(clean(row?.command));
}

/**
 * What the settle can state about one run's initiative attach. Pure: reads the stores, writes nothing.
 *
 * @param {object} input
 * @param {string} input.tree the run's own tree (lib/job-trees.js `jobTreePath`)
 * @param {object|null} input.initiatives the initiative store (lib/initiatives.js)
 * @param {object|null} input.remoteWrites the permission dock holding this panel's pending questions
 * @param {object|null} input.permissionsHistory the durable permission history (lib/permissions-history.js)
 * @param {number|null} input.port this panel's own port, quoted when its dock holds the question
 * @returns {{state: string, initiative: string|null, initiativeId: string|null, requestId: string|null, port: number|null, at: string|null, by: string|null, count: number, why: string}}
 */
export function runInitiativeFact({ tree = "", initiatives = null, remoteWrites = null, permissionsHistory = null, port = null } = {}) {
  const path = clean(tree);
  const base = {
    state: "not attempted",
    initiative: null,
    initiativeId: null,
    requestId: null,
    port: null,
    at: null,
    by: null,
    count: 0,
    why: "",
  };
  // A run with no tree of its own (an assistant turn, a check run) has nothing an initiative could hold. Said out
  // loud, because "the payload says nothing" is the defect this row is about.
  if (!path) {
    return { ...base, why: "this run had no tree of its own, so no initiative attach was possible" };
  }
  const key = normTreePath(path);

  // 1. APPLIED. The store says the tree is in an initiative; the field quotes the NEWEST attachment when it is in
  //    several, because a tree may belong to two pieces of work and the reader's first chip is the newer one.
  let held = [];
  if (initiatives && typeof initiatives.forTree === "function") {
    try {
      held = initiatives.forTree(path) || [];
    } catch {
      held = [];
    }
  }
  if (held.length) {
    const rows = held.map((rec) => {
      let info = null;
      try {
        info = typeof initiatives.attachmentInfo === "function" ? initiatives.attachmentInfo(path, rec?.id) : null;
      } catch {
        info = null;
      }
      return { id: clean(rec?.id), title: clean(rec?.title), at: iso(info?.at), by: clean(info?.by) || null };
    });
    const newest = rows.slice().sort((a, b) => (Date.parse(b.at || "") || 0) - (Date.parse(a.at || "") || 0))[0];
    return {
      ...base,
      state: "applied",
      initiative: newest.title || newest.id || null,
      initiativeId: newest.id || null,
      at: newest.at,
      by: newest.by,
      count: rows.length,
      why: rows.length > 1 ? `the tree is in ${rows.length} initiatives; the newest attachment is the one named` : "",
    };
  }

  // 2. QUEUED IN THIS PANEL'S DOCK. The 202 the worker read is this record, and the port is this panel's own.
  const parked = pendingOf(remoteWrites)
    .map((rec) => ({ rec, move: moveOf(rec) }))
    .find(({ rec, move }) => move && move.verb === "add" && clean(rec.kind) === "initiative" && normTreePath(rec.worktree) === key);
  if (parked) {
    const id = clean(parked.move.initiative) || null;
    return {
      ...base,
      state: "queued",
      initiative: titleOf(initiatives, id) || clean(parked.move.title) || oneLine(parked.rec.title) || null,
      initiativeId: id,
      requestId: clean(parked.rec.id) || null,
      port: portOf(port),
      at: iso(parked.rec.at),
      why: "the question is in this panel's dock and nothing is attached until it is answered",
    };
  }

  // 3. QUEUED IN ANOTHER PANEL'S DOCK. The durable history is the only record left when the run settles somewhere
  //    other than the instance that took the POST - the shape a panel dying mid-run leaves behind.
  const rows = historyRowsOf(permissionsHistory).filter((row) => isMoveRow(row, key));
  const open = rows.find((row) => clean(row.status) === "open" && /^add\s/i.test(clean(row.command)));
  if (open) {
    const parsed = moveOf({ command: open.command });
    const id = parsed?.initiative || null;
    return {
      ...base,
      state: "queued",
      initiative: (id ? titleOf(initiatives, id) : "") || clean(parsed?.title) || null,
      initiativeId: id,
      requestId: clean(open.requestId || open.key) || null,
      at: iso(open.askedAt),
      why: "the question is held by another panel's dock (this panel is not the one that took the ask), so no port is quoted",
    };
  }

  // 4. NOT ATTEMPTED, with the nearest thing that happened named when the history can name one. The rows come newest
  //    first from the store, so the first one about this tree is the last attempt.
  const last = rows[0] || null;
  let why = "no initiative attachment names this tree and no attach question is waiting";
  if (last) {
    const ref = clean(last.requestId || last.key);
    const named = ref ? ` (${ref})` : "";
    if (clean(last.status) === "answered") {
      why = `the attach question${named} was answered ${clean(last.choice) || "by the reader"}, so the tree was never filed`;
    } else if (clean(last.status) === "expired") {
      const closed = clean(last.closedWhy);
      why = `the attach question${named} expired unanswered${closed ? ` (${closed})` : ""}, so the tree was never filed`;
    }
  }
  return { ...base, why };
}

/**
 * One line for the completion notice and the card's chip, in the payload's own voice. Empty for a payload built
 * before this field existed (or by a panel with no initiative store), so nothing is claimed that was not measured.
 */
export function initiativeAttachLine(fact) {
  if (!fact || typeof fact !== "object") return "";
  const state = clean(fact.state);
  const title = clean(fact.initiative);
  const named = title ? `"${oneLine(title, 60)}"` : "";
  if (state === "applied") {
    const who = clean(fact.by);
    const when = clean(fact.at);
    const by = who ? ` (attached by ${who}${when ? ` at ${when}` : ""})` : when ? ` (attached ${when})` : "";
    const many = Number(fact.count) > 1 ? ` - and it is in ${Number(fact.count)} initiatives` : "";
    return `applied - the tree is on ${named || "an initiative"}${by}${many}`;
  }
  if (state === "queued") {
    const where = Number.isFinite(Number(fact.port)) && Number(fact.port) > 0 ? `on ${Number(fact.port)}` : "on another panel's dock";
    const ref = clean(fact.requestId);
    const tail = ref ? ` (question ${ref}${clean(fact.why) ? `, ${oneLine(fact.why, 90)}` : ""})` : "";
    return `queued ${where} - ${named || "the attach"} is waiting on your answer and nothing is attached yet${tail}`;
  }
  if (state === "not attempted") return `not attempted - ${oneLine(fact.why, 160) || "nothing was attached and nothing is waiting"}`;
  return "";
}
