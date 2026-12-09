// THE BOOT PASS THAT CLOSES THE SESSIONS NOBODY IS RUNNING (queue row 1077), beside the one predicate that says
// which gateway sessions are the panel's own.
//
// The defect this repairs, measured on the live gateway after the 2.20.2 bounce: 204 sessions listed, 148 with no
// `ended_at`, and only 20 of those matching a job record the panel still held. A run lives in the gateway, so a
// gateway or panel bounce ends the run without anybody stamping `ended_at` on its session: the session then reads
// OPEN for ever, a re-attach pass is handed a list of sessions that look live and link to nothing, and a row can
// read stale while its session reads running.
//
// So at boot, AFTER the restored cards have been reconciled and the runs inherited from an earlier gateway have been
// asked to stop, the panel reads the gateway's own session list (`GET /api/sessions`) with the key it already holds
// and closes every session IT STARTED for which its store holds no live job, writing `ended_at` through the one route
// that has it (`PATCH /api/sessions/<id>` with `end_reason`, which the gateway stores as the end stamp and reason).
// Four rules keep that from being a weapon:
//
//   * a session a LIVE job names is never touched. That is the one-live-agent rule, and it is the same set the
//     re-attach path already works from - a session that maps to a running job is left alone and re-attached exactly
//     as before;
//   * a session whose RUN the runs API still knows is never closed even when the job record is gone (a reset store, a
//     fresh clone). The runs API's word outranks an empty store, and the session is REPORTED by run id and tree so the
//     reader is told about the work instead of losing it;
//   * a session the panel did not open is never closed - a `cli`, `local`, `oneshot` or `cron` session belongs to
//     whatever started it, and a panel that closed a reader's shell session would be the same blindness in reverse.
//     The panel closes only what it opened: `source: api_server` (the Runs API this panel drives) or one of its own
//     thread names;
//   * a list that never arrived closes NOTHING. An unread gateway is not evidence about any session.
//
// The end reason is a plain sentence naming the panel, because it is what the reader (and the gateway's own
// dashboard) sees on the session afterwards. It is deliberately NOT one of the gateway's automatic-cleanup reasons:
// an explicit close is the kind a later turn on the same session may clear (`reopen_if_explicitly_closed`), which is
// what keeps a closed idle session resumable.

import { TERMINAL_RUN } from "./run-words.js";

export const PANEL_CLOSE_REASON = "panel closed it: no live job in the panel store at boot";

// The thread names the panel gives its own runs (lib/hermes-runtime.js `makeThreadName`, lib/assistants.js `threadFor`).
// A session named this way was opened by this panel, whatever its job store says now.
export const PANEL_THREAD_PREFIXES = ["wtgui-", "panel-assistant"];

// The source the Runs API stamps on every session a run creates (gateway `_SESSION_SOURCE`).
export const PANEL_SESSION_SOURCE = "api_server";

// The gateway's own page cap is 200 (`_parse_nonnegative_int(..., maximum=200)`), so ask for that and stop after
// MAX_PAGES: 1,000 sessions is more than a day's history on this box, and an unbounded walk on a big store would make
// boot wait on a list nobody needs.
export const SESSION_LIST_LIMIT = 200;
export const SESSION_LIST_MAX_PAGES = 5;

// Close a bounded number per boot, four requests at a time. A refused or slow close is logged and the session is
// left open for the next boot; nothing waits on it for longer than this budget.
export const SESSION_CLOSE_MAX = 400;
export const SESSION_CLOSE_CONCURRENCY = 4;
export const SESSION_CLOSE_TIMEOUT_MS = 5000;
export const SESSION_CLOSE_BUDGET_MS = 20_000;

/** Is this id one the PANEL named - a run's thread, or an assistant's own conversation? */
export function panelThreadId(id) {
  const s = String(id || "").trim();
  return Boolean(s) && PANEL_THREAD_PREFIXES.some((p) => s.startsWith(p));
}

/**
 * Is this gateway session the PANEL's to close? True for a panel thread name, a child of one (a delegated run's
 * session carries the parent), or any `api_server` session - the Runs API is what this panel drives. False for a
 * reader's own `cli` / `local` / `oneshot` / `cron` session, which is never closed by the panel.
 */
export function panelOwnedSession(session = {}) {
  if (panelThreadId(session?.id)) return true;
  if (panelThreadId(session?.parent_session_id)) return true;
  return String(session?.source || "").trim() === PANEL_SESSION_SOURCE;
}

function headersOf(door) {
  const h = { "Content-Type": "application/json", Accept: "application/json" };
  if (door && door.key) h.Authorization = `Bearer ${door.key}`;
  return h;
}

/**
 * Every session the gateway lists, page by page. `read: false` is its own answer - the caller must close nothing on
 * it - and it carries the reason (a status, a transport error, a body that was not the list this route serves).
 *
 * @returns {Promise<{read: boolean, sessions: object[], error: string|null, pages: number}>}
 */
export async function readGatewaySessions({ door = null, fetchImpl = fetch, limit = SESSION_LIST_LIMIT, maxPages = SESSION_LIST_MAX_PAGES, timeoutMs = SESSION_CLOSE_TIMEOUT_MS } = {}) {
  const base = String(door?.url || "").replace(/\/+$/, "");
  if (!base) return { read: false, sessions: [], error: "no gateway door", pages: 0 };
  const sessions = [];
  let pages = 0;
  let offset = 0;
  for (; pages < maxPages; pages += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${base}/api/sessions?limit=${limit}&offset=${offset}`, { headers: headersOf(door), signal: ctrl.signal });
      if (!res.ok) return { read: false, sessions, error: `HTTP ${res.status}`, pages: pages + 1 };
      const body = await res.json();
      const rows = Array.isArray(body?.data) ? body.data : Array.isArray(body?.sessions) ? body.sessions : null;
      if (!rows) return { read: false, sessions, error: "the answer carried no session list", pages: pages + 1 };
      sessions.push(...rows);
      offset += rows.length || limit;
      if (!body.has_more || !rows.length) return { read: true, sessions, error: null, pages: pages + 1 };
    } catch (e) {
      const why = e && e.name === "AbortError" ? `no answer in ${timeoutMs}ms` : String((e && e.message) || e).slice(0, 160);
      return { read: false, sessions, error: why, pages: pages + 1 };
    } finally {
      clearTimeout(timer);
    }
  }
  // The pages we read are still usable evidence; the cap is reported so the log says the walk was bounded.
  return { read: true, sessions, error: null, pages, capped: true };
}

/**
 * Close ONE session at the gateway: `PATCH /api/sessions/<id>` with an `end_reason`, which is the route that stamps
 * `ended_at`. The answer's own `ended_at` is carried back so the caller (and its test) can see the stamp was written
 * rather than inferring it from `ok`.
 *
 * @returns {Promise<{ok: boolean, status: number|null, code: string|null, endedAt: number|string|null, error: string|null}>}
 */
export async function closeGatewaySession({ door = null, id = "", reason = PANEL_CLOSE_REASON, fetchImpl = fetch, timeoutMs = SESSION_CLOSE_TIMEOUT_MS } = {}) {
  const base = String(door?.url || "").replace(/\/+$/, "");
  const session = String(id || "").trim();
  if (!base || !session) return { ok: false, status: null, code: "no_door", endedAt: null, error: "no gateway door or no session id" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${base}/api/sessions/${encodeURIComponent(session)}`, {
      method: "PATCH",
      headers: headersOf(door),
      body: JSON.stringify({ end_reason: String(reason || PANEL_CLOSE_REASON) }),
      signal: ctrl.signal,
    });
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* a body that is not JSON says nothing the status has not already said */
    }
    const code = String(body?.error?.code || body?.code || "").trim() || null;
    if (!res.ok) return { ok: false, status: res.status, code, endedAt: null, error: `HTTP ${res.status}${code ? ` ${code}` : ""}` };
    const row = body?.session && typeof body.session === "object" ? body.session : null;
    return { ok: true, status: res.status, code, endedAt: row?.ended_at ?? null, error: null };
  } catch (e) {
    const why = e && e.name === "AbortError" ? `no answer in ${timeoutMs}ms` : String((e && e.message) || e).slice(0, 160);
    return { ok: false, status: null, code: null, endedAt: null, error: why };
  } finally {
    clearTimeout(timer);
  }
}

/** Run `fn` over `items`, `n` at a time, keeping the input order in the answers. */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * THE BOOT PASS. Reads the gateway's session list and closes every session the panel owns that no live job holds,
 * reports the sessions a run still holds (by run id and tree) and leaves everything that is not the panel's alone.
 *
 * @param {object} o
 * @param {{url: string, key: string}} o.door            the panel's own gateway door (listener base + key)
 * @param {() => Set<string>} o.liveSessions             ids of sessions a LIVE job names, read at each decision
 * @param {Array<{session: string, runId: string, tree: string|null, row: number|null}>} o.runPointers
 *        run ids the panel still knows outside its job store (a queue row's own `runId` and tree)
 * @param {(runId: string) => Promise<{read: boolean, gone: boolean, status: string}>} o.runStateOf
 * @returns {Promise<{read: boolean, closed: object[], kept: object[], reported: object[], left: object[], errors: object[], pages: number}>}
 */
export async function reconcileSessionsAtBoot({
  door = null,
  liveSessions = () => new Set(),
  runPointers = [],
  runStateOf = async () => ({ read: false, gone: false, status: "" }),
  readSessions = readGatewaySessions,
  closeSession = closeGatewaySession,
  log = () => {},
  now = Date.now,
  closeMax = SESSION_CLOSE_MAX,
  concurrency = SESSION_CLOSE_CONCURRENCY,
  budgetMs = SESSION_CLOSE_BUDGET_MS,
} = {}) {
  const out = { read: false, closed: [], kept: [], reported: [], left: [], errors: [], pages: 0 };
  const list = await readSessions({ door });
  out.pages = Number(list.pages) || 0;
  out.read = list.read === true;
  if (!out.read) {
    log(`boot sessions: the gateway session list could not be read (${list.error || "no answer"}) - nothing was closed`);
    return out;
  }
  const liveNow = () => {
    const raw = typeof liveSessions === "function" ? liveSessions() : liveSessions;
    return raw instanceof Set ? raw : new Set(Array.isArray(raw) ? raw : []);
  };
  const pointers = new Map();
  for (const p of runPointers || []) {
    const session = String(p?.session || "").trim();
    const runId = String(p?.runId || "").trim();
    if (!session || !runId || pointers.has(session)) continue;
    pointers.set(session, { runId, tree: String(p?.tree || "").trim() || null, row: p?.row ?? null });
  }

  const candidates = [];
  for (const s of list.sessions || []) {
    const id = String(s?.id || "").trim();
    if (!id) continue;
    // An ended session is already closed: `ended_at` is the field this pass exists to write, so its presence is the
    // one thing that makes a session nobody's to touch.
    if (s.ended_at) continue;
    if (liveNow().has(id)) {
      out.kept.push({ id });
      continue;
    }
    if (!panelOwnedSession(s)) {
      out.left.push({ id, source: String(s.source || "").trim() || null, why: "not a session this panel opened" });
      continue;
    }
    candidates.push({ id, session: s });
  }

  // The runs API outranks an empty store: a session whose run it still knows is a run the reader can still be told
  // about, so it is left open and reported by run id and tree. A 404 (the runs API does not know it) is the evidence
  // that lets the close go ahead; an unreadable answer is not evidence either way, and the session is left open.
  const closable = [];
  for (const c of candidates) {
    const ptr = pointers.get(c.id) || null;
    if (!ptr) {
      closable.push(c);
      continue;
    }
    let state = { read: false, gone: false, status: "" };
    try {
      state = (await runStateOf(ptr.runId)) || state;
    } catch {
      state = { read: false, gone: false, status: "" };
    }
    const status = String(state.status || "").trim().toLowerCase();
    if (state.read === true && !TERMINAL_RUN.has(status)) {
      out.reported.push({ session: c.id, runId: ptr.runId, tree: ptr.tree, row: ptr.row, status: status || "unknown", why: "the runs API still holds this run" });
      continue;
    }
    if (state.read !== true && state.gone !== true) {
      out.reported.push({ session: c.id, runId: ptr.runId, tree: ptr.tree, row: ptr.row, status: null, why: "the runs API could not be asked, so nobody can say the work ended" });
      continue;
    }
    closable.push(c);
  }

  const deadline = Number(budgetMs) > 0 ? now() + Number(budgetMs) : 0;
  const capped = closable.slice(0, Math.max(0, Number(closeMax) || 0));
  for (const rest of closable.slice(capped.length)) out.left.push({ id: rest.id, source: null, why: `above the ${closeMax} closes one boot allows` });
  const answers = await pool(capped, concurrency, async (c) => {
    if (deadline && now() > deadline) {
      return { id: c.id, deferred: true };
    }
    const answer = await closeSession({ door, id: c.id, reason: PANEL_CLOSE_REASON });
    return { id: c.id, answer };
  });
  for (const row of answers) {
    if (row?.deferred) {
      out.left.push({ id: row.id, source: null, why: "the close budget for this boot ran out" });
      continue;
    }
    const answer = row?.answer || {};
    if (answer.ok) out.closed.push({ id: row.id, endedAt: answer.endedAt ?? null });
    else if (answer.code === "session_not_found" || answer.status === 404) out.left.push({ id: row.id, source: null, why: "the gateway already had no such session" });
    else out.errors.push({ id: row.id, error: answer.error || "the close was refused" });
  }
  const counts = `closed ${out.closed.length}, kept ${out.kept.length} live, reported ${out.reported.length} run(s), left ${out.left.length}, failed ${out.errors.length}`;
  log(`boot sessions: ${counts} (${list.sessions.length} session(s) listed${list.capped ? `, the walk was capped at ${out.pages} page(s)` : ""})`);
  for (const r of out.reported) log(`boot sessions: session ${r.session} is held by run ${r.runId} in ${r.tree || "a tree nobody recorded"} - left open (${r.why})`);
  for (const e of out.errors) log(`boot sessions: session ${e.id} was NOT closed (${e.error}) - it stays open and the next boot asks again`);
  return out;
}
