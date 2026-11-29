// WHAT THE PAGE SAID, KEPT AFTER THE TAB IS GONE.
//
// The panel already had one client-side recorder (public/perf-log.js): a sessionStorage ring of navigations, long
// tasks, slow /api reads, stream drops and page errors, readable in the open tab with `__wagPerf.summary()`. That
// ring dies with the tab, which is exactly the case a post-mortem needs — the tab that felt a freeze is usually the
// tab that was reloaded. This module is the server half of the same record: the page posts the console warnings,
// console errors and uncaught errors it would otherwise lose, and they sit in a bounded ring beside `slowRequests`
// in GET /api/diagnostics.
//
// The bounds are the design, not decoration. An error storm (one console.error inside a render loop) must cost a
// fixed number of bytes and no disk writes: the panel's last outage was a heap OOM (2026-11-28), and a log path that
// grows on every page error would rebuild it. So: a fixed ring, a byte cap, consecutive-duplicate collapse, and a
// per-client rate limit. What is dropped is counted, never silently swallowed.
//
// Nothing here trusts the caller: a page URL loses its query (a token can ride there), text is flattened and
// truncated, and only three kinds are accepted. The mirror line into the server's own log is throttled, because the
// rotating server log is the other place a reader looks after a restart.

export const CLIENT_LOG_PATH = "/api/client-log";

// A page error can carry a stack, but a one-line sentence is what an operator reads in a ring entry. The byte cap
// is on the whole ring, so the character cap is what keeps one huge message from crowding every other entry out.
const MAX_TEXT_CHARS = 300;
const MAX_PAGE_CHARS = 160;
const MAX_BATCH_ENTRIES = 20;
const DEFAULT_KEPT = 200;
const DEFAULT_BYTES_LIMIT = 64 * 1024;
const DEFAULT_RATE_PER_MINUTE = 180;
const DEFAULT_MIRROR_GAP_MS = 5000;
const MAX_CLIENTS = 64;
const RATE_WINDOW_MS = 60_000;
const KINDS = new Set(["console", "error", "rejection"]);

const iso = (ms) => new Date(ms).toISOString();
const flatten = (value) => String(value == null ? "" : value).replace(/\s+/g, " ").trim();

// The page names its own URL; the query is dropped because the panel's shell is reached with tokens and flags there.
function cleanPage(value) {
  const raw = flatten(value);
  if (!raw) return "/";
  try {
    return new URL(raw, "http://page.invalid").pathname.slice(0, MAX_PAGE_CHARS) || "/";
  } catch {
    return "/";
  }
}

export function createClientLog({
  now = () => Date.now(),
  kept = DEFAULT_KEPT,
  bytesLimit = DEFAULT_BYTES_LIMIT,
  ratePerMinute = DEFAULT_RATE_PER_MINUTE,
  mirrorGapMs = DEFAULT_MIRROR_GAP_MS,
  mirror = null,
  sink = null,
} = {}) {
  const entries = [];
  const rates = new Map();
  let bytes = 0;
  let received = 0;
  let dropped = 0;
  let mirrorSuppressed = 0;
  let lastMirrorAt = 0;

  // One rolling minute per client, and a hard cap on the map: a proxy that presents a new address per request must
  // not turn the limiter into the leak.
  function rateFor(client) {
    const at = now();
    let row = rates.get(client);
    if (!row) {
      row = { start: at, count: 0 };
      rates.set(client, row);
      if (rates.size > MAX_CLIENTS) rates.delete(rates.keys().next().value);
    } else if (at - row.start >= RATE_WINDOW_MS) {
      row.start = at;
      row.count = 0;
    }
    return row;
  }

  function trim() {
    while (entries.length > kept || bytes > bytesLimit) {
      const gone = entries.shift();
      if (!gone) break;
      bytes -= gone.bytes;
    }
  }

  // Take one batch the page posted. Validation is cheap and lossy on purpose: a malformed entry costs a counter,
  // never an exception the page would retry into a loop.
  function record(client = "unknown", body = null) {
    const page = cleanPage(body && body.page);
    const posted = Array.isArray(body && body.entries) ? body.entries : [];
    const list = posted.slice(0, MAX_BATCH_ENTRIES);
    dropped += posted.length - list.length;
    const at = now();
    const rate = rateFor(String(client || "unknown"));
    let accepted = 0;
    let first = null;
    for (const raw of list) {
      const kind = String((raw && raw.kind) || "");
      if (!KINDS.has(kind)) {
        dropped += 1;
        continue;
      }
      const level = kind === "console" ? String((raw && raw.level) || "") : "error";
      if (level !== "warn" && level !== "error") {
        dropped += 1;
        continue;
      }
      const text = flatten(raw && raw.text).slice(0, MAX_TEXT_CHARS);
      if (!text) {
        dropped += 1;
        continue;
      }
      if (rate.count >= ratePerMinute) {
        dropped += 1;
        continue;
      }
      rate.count += 1;
      accepted += 1;
      received += 1;
      if (!first) first = { level, text };
      // The durable half (lib/client-log-file.js) sees the errors and rejections, never the console warnings: the
      // warnings are the storm, and the ring is where a storm is bounded. A sink that throws is the request's
      // problem, not the page's, so it is swallowed.
      if (kind !== "console" && typeof sink === "function") {
        try {
          sink({ at: iso(at), page, kind, level, text });
        } catch {
          /* see above */
        }
      }
      const last = entries[entries.length - 1];
      if (last && last.page === page && last.kind === kind && last.level === level && last.text === text) {
        last.count += 1;
        last.at = iso(at);
        continue;
      }
      const entryBytes = Buffer.byteLength(text) + Buffer.byteLength(page) + 32;
      entries.push({ at: iso(at), page, kind, level, text, count: 1, bytes: entryBytes });
      bytes += entryBytes;
      trim();
    }
    if (accepted && typeof mirror === "function") {
      if (at - lastMirrorAt >= mirrorGapMs) {
        mirror(`client ${first.level} ${page}: ${first.text}`);
        lastMirrorAt = at;
      } else {
        mirrorSuppressed += 1;
      }
    }
    return { accepted, dropped, kept: entries.length };
  }

  // The read /api/diagnostics serves. `bytes` is reported so the cap is visible, and the entries are copied so a
  // caller cannot hold a live row and edit it.
  function snapshot() {
    return {
      kept: entries.length,
      limit: kept,
      bytes,
      bytesLimit,
      received,
      dropped,
      mirrorSuppressed,
      entries: entries.map(({ bytes: _bytes, ...entry }) => ({ ...entry })),
    };
  }

  return { record, snapshot };
}
