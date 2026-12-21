// ---- Who may write, and how a reader attaches ----------------------------------------------
// Everything here knows about `req` and `res` and knows nothing about worktrees, jobs, the store or
// the scheduler: an SSE reader attaches, and a write is admitted only from the panel's own page or
// with the panel's token. The two functions that used to read a module-level singleton are handed it
// instead - `authorised(req, token)` and `handleStream(req, res, { clients, snapshot })` - so this
// file imports no domain state at all and can be read on its own.
//
// The response and body helpers that used to sit above these moved to lib/http/respond.js, so a
// route can import the way it answers without also importing the way a caller is let in.

// The shared leveled logger (lib/log.js): one switch for the whole process, so a refused write and
// a dropped stream land in the panel's log at the severity they deserve.
import { logger, log } from "../log.js";

// A reader may ask for the LEAN shape: `?shape=delta` on the stream URL (public/core/sse.js). It means "I apply the
// board frame, so after it send me only what the board frame did not carry" - see `snapshotFrame` below. A reader
// that does not ask (an older tab, a script, a curl) is answered exactly as before: the board, then the full
// snapshot. The shape is per client, so a panel that has an old tab open and a new one beside it serves each what
// it understands, and no deploy can blank a board a reader already had.
const DELTA_SHAPE = "delta";

function wantsDelta(req) {
  try {
    return new URL(String((req && req.url) || ""), "http://127.0.0.1").searchParams.get("shape") === DELTA_SHAPE;
  } catch {
    return false;
  }
}

// THE STATE A TAB SAYS IT HOLDS (queue row 1354): `?seq=<n>`, the same parameter the poll sends (routes/state.js).
// `null` means the tab named nothing, which is every first load: a page that has never applied a frame has no state to
// measure a difference from, and it must be handed the board. Only a whole number travels: anything else is a tab
// speaking a language this server does not know, and the board frame is the safe answer to it.
function resumeSeq(req) {
  try {
    const raw = new URL(String((req && req.url) || ""), "http://127.0.0.1").searchParams.get("seq");
    if (raw === null || raw === "") return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

// Attach one SSE reader: the current snapshot first, then whatever `broadcast` pushes at it. The
// client set and the snapshot producer belong to the composition root, so both arrive as arguments
// — `metrics` (optional) is the composition root's stream counter object, which /api/diagnostics
// reports: connect/disconnect counts, the snapshot's build cost, write errors. `snapshot()` runs
// on the event loop for THIS client, so its duration is measured and named rather than guessed at
// the next "the page took forever to open".
//
// `snapshotFrame({ boardBody, board })` (optional) is the LEAN second frame: the composition root owns the snapshot,
// so it is handed the exact board text this client just received and answers with the frame that takes that client
// from it to the current state (lib/snapshot-delta.js). `board` is that same text PARSED, when the composition root
// can hand it (`boardBaseline`, the cache's parsed twin of the bytes it just wrote): an attach then costs no parse of
// its own frame. Without it - or for a client that did not ask for the lean shape - the full snapshot goes out as it
// always did.
//
// `snapshotSince(seq)` (optional) is the frame a RETURNING tab needs first (queue row 1354): the client is holding the
// state at `seq` and only wants what moved since, or `null` when the composition root cannot name that state, which
// is when the board frame below is the answer. A tab that names a state it holds is not sent the board frame at all.
export function handleStream(req, res, { clients, boardText, boardBaseline = null, snapshotText, snapshotFrame = null, snapshotSince = null, metrics = null, fullReady = null }) {
  const addr = String((req.socket && req.socket.remoteAddress) || "?").replace(/^::ffff:/, "");
  const lean = wantsDelta(req);
  if (lean) res.wagShape = DELTA_SHAPE;
  const openedAt = Date.now();
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  if (metrics) {
    metrics.connected += 1;
    metrics.lastConnectAt = new Date(openedAt).toISOString();
  }
  // A socket that dies mid-write is the frontend's "yellow dot" in the making: count it, name it,
  // and let the disconnect below record how long the client had actually held the stream.
  res.on("error", (e) => {
    if (metrics) metrics.writeErrors += 1;
    logger.warn(`stream: write error for ${addr}: ${String((e && e.message) || e)}`);
  });
  req.on("close", () => {
    const heldMs = Date.now() - openedAt;
    if (metrics) {
      metrics.disconnected += 1;
      metrics.lastDisconnectAt = new Date().toISOString();
      metrics.lastDisconnectHeldMs = heldMs;
    }
    clients.delete(res);
    log(`client disconnected (${clients.size} streaming)`);
    logger.debug(`stream: ${addr} left after ${Math.round(heldMs / 1000)}s (${clients.size} streaming)`);
  });
  // THE DIFFERENCE FIRST, AND NOTHING IN FRONT OF IT (queue row 1354). A tab that was open across a panel restart, or
  // one that reconnects a dropped stream, already holds a frame: its board is drawn and its panes are filled, so the
  // only thing it needs from this attach is what moved while it was away. The number it names is the state it holds,
  // and `snapshotSince` answers the difference from it - or `null` when this process cannot name that state, which is
  // every tab holding a frame from an earlier process, and every tab whose baseline the tombstone ring has forgotten.
  // Then the board frame below is the answer, and it is the ONLY answer for a page that named nothing at all: the board
  // is what paints a page before its panes exist (plan item 6 measured 4.06 MB of it in front of a 1.6 MB delta on
  // every attach, 5.96 MB where about 1.7 MB does the same work for a tab that already has the board).
  //
  // NOT DURING THE BOOT PASS. The difference is a full state build, and not building one while the boot walks the fleet
  // is what that deferral (below) exists for; the board frame is served from the cache, so a returning tab paints with
  // everyone else and takes the boot's own broadcast as its full frame. It is marked exactly as a first-load tab is.
  const held = lean ? resumeSeq(req) : null;
  if (held !== null && typeof snapshotSince === "function" && !(typeof fullReady === "function" && !fullReady())) {
    const t = process.hrtime.bigint();
    // Attached BEFORE the frame is built, and the whole block runs on this turn: a push cannot interleave between the
    // two, and the composition root sees this tab in `clients` while it decides what the frame is measured against.
    clients.add(res);
    let frame = null;
    try {
      frame = snapshotSince(held);
    } catch (e) {
      if (metrics) metrics.writeErrors += 1;
      logger.warn(`stream: the resume frame for ${addr} could not be built: ${String((e && e.message) || e)}`);
    }
    if (frame) {
      const ms = Number(process.hrtime.bigint() - t) / 1e6;
      if (metrics) metrics.lastSnapshot = { ms: Math.round(ms), bytes: frame.length, at: new Date().toISOString() };
      logger.debug(`stream: ${addr} resumed at seq ${held} - delta ${Math.round(ms)}ms, ${(frame.length / 1048576).toFixed(2)}MB, no board frame`);
      try {
        res.write(frame);
        log(`client connected (${clients.size} streaming)`);
      } catch (e) {
        if (metrics) metrics.writeErrors += 1;
        clients.delete(res);
      }
      return;
    }
    // The number meant nothing to this process: the tab is a first load as far as the next frame is concerned.
    clients.delete(res);
  }
  // THE BOARD FIRST. `boardText()` is the projects, their rows, the settings the page draws them with, the tree list
  // and the hosts - a few hundred KB. The full snapshot carries the per-row todos and collisions plus the job,
  // assistant and approval panes, another ~2 MB built and stringified on this same loop: it goes out on the next
  // turn, after these bytes are on the socket, so the page is clickable while it is still being built.
  const startedAt = process.hrtime.bigint();
  const body = boardText();
  const boardMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
  res.write(`event: board\ndata: ${body}\n\n`);
  clients.add(res);
  log(`client connected (${clients.size} streaming)`);
  logger.debug(`stream: ${addr} attached (${clients.size} streaming) — board ${Math.round(boardMs)}ms, ${(body.length / 1048576).toFixed(2)}MB`);
  setImmediate(() => {
    if (res.destroyed || res.writableEnded) return;
    // NOT while the boot pass is walking the fleet. Nothing goes on the wire during it (the store's own gate), so
    // this client cannot use the panes yet, and the full build+stringify would run on the same loop that is trying
    // to finish the boot - 1.2-2.5s measured per reader. The boot's `finally` broadcasts the full snapshot to every
    // attached client the moment it finishes, so waiting loses nothing: the board frame above is already painted.
    // The client is marked, and that broadcast sends it a FULL frame whatever shape it asked for, because it never
    // received the frame that would make a delta meaningful.
    if (typeof fullReady === "function" && !fullReady()) {
      res.wagNeedsFull = true;
      logger.debug(`stream: ${addr} full snapshot deferred until the boot pass finishes`);
      return;
    }
    const t = process.hrtime.bigint();
    let frame = "";
    try {
      // The lean reader already applied the board frame, so it is handed the board text it received - and, when the
      // composition root keeps it, that text parsed - and answered with only what the board frame did not carry.
      // Everyone else gets the full snapshot, byte for byte as before.
      const board = lean && typeof boardBaseline === "function" && typeof snapshotFrame === "function" ? boardBaseline(body) : null;
      frame = lean && typeof snapshotFrame === "function" ? snapshotFrame({ boardBody: body, board }) : `event: snapshot\ndata: ${snapshotText()}\n\n`;
    } catch (e) {
      if (metrics) metrics.writeErrors += 1;
      logger.warn(`stream: the snapshot for ${addr} could not be built: ${String((e && e.message) || e)}`);
      return;
    }
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    if (metrics) metrics.lastSnapshot = { ms: Math.round(ms), bytes: frame.length, at: new Date().toISOString() };
    logger.debug(`stream: ${addr} ${lean ? "delta" : "snapshot"} ${Math.round(ms)}ms, ${(frame.length / 1048576).toFixed(2)}MB`);
    try {
      res.write(frame);
    } catch (e) {
      if (metrics) metrics.writeErrors += 1;
      clients.delete(res);
    }
  });
}

// Did this request come in over loopback — i.e. from the machine the panel runs on? That is the panel's
// own UI, and it is the only caller allowed in without a token.
export function isLoopback(req) {
  const addr = String((req.socket && req.socket.remoteAddress) || "").toLowerCase().replace(/^::ffff:/, "");
  return addr === "::1" || addr.startsWith("127.");
}

// Loopback is allowed exactly as before, so the local board is untouched. Anything else — the LAN, a
// tailnet — is allowed only when the panel holds a token (PANEL_TOKEN, from the environment, never
// config.json) AND the request sends it in x-panel-token; with no token configured off-machine writes
// are refused outright. Every write route
// can spawn a process or write a file, so an unauthenticated one reachable from another host is remote
// code execution — the refusal has to be the default, not something a route has to remember.
// A refusal is logged with the address it came from: a 403 nobody can see is a bug report nobody can act on.
//
// `token` is passed in per request rather than captured: the panel can reload its config while a
// route is in flight, and a token read at boot would be the wrong one after that.
export function authorised(req, token) {
  if (isLoopback(req)) return true;
  const addr = (req.socket && req.socket.remoteAddress) || "?";
  if (!token) {
    logger.warn(`write refused from ${addr}: no PANEL_TOKEN in the environment, so non-loopback writes are off`);
    return false;
  }
  if (req.headers["x-panel-token"] === token) return true;
  logger.warn(`write refused from ${addr}: missing or wrong x-panel-token`);
  return false;
}

// Did this write come from the panel's own PAGE, as opposed to any other client that can reach the loopback port
// (a run's shell among them)? A browser attaches `Origin` to every POST it makes, same-origin ones included, and
// `Origin` is a forbidden header name: page script cannot set it, so the value the page sends is the browser's own
// account of where the request came from. Comparing it with the `Host` the request arrived on is therefore a real
// test of "same-origin page", and a `curl`/`fetch` from a worker's shell has no Origin at all.
//
// It is not a secret and it is not a security boundary against a local process that forges the header on purpose;
// it is the difference between the reader pressing a control and a route a run stumbles into. Routes that must stay
// the reader's own (reassigning a worktree's assistant, which will drive who wakes on that tree) ask this as well
// as `authorised`, and say why in their own comment.
export function pageCaller(req) {
  const origin = String((req && req.headers && req.headers.origin) || "").trim().toLowerCase();
  const host = String((req && req.headers && req.headers.host) || "").trim().toLowerCase();
  if (!origin || !host) return false;
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return url.host.toLowerCase() === host;
  } catch {
    return false;
  }
}
