// ONE ANSWER PER KEY, AND A SECOND POLL WAITS FOR IT (queue row 1287).
//
// The reader's symptom was a clarify card he could not answer: `GET /api/assistant/queue` answered in 290 s at 06:21:09,
// 160 s at 06:30:08 and 79 s at 06:23:05, and the panel logged 253 slow-request warnings in fifteen minutes. The shape
// was not one slow route. It was several pollers - the Clarify badge every 4 s, the Collisions badge every 4 s, the
// settings pane's banner every 5 s, the console's tool reads - each starting its OWN whole-store scan on one event loop,
// so a read that costs 300 ms ran while three others ran, and the queue depth compounded into minutes.
//
// This module is the cost-per-poll answer the row asked for. It is deliberately small and knows nothing about routes:
//
//   ONE KEY, ONE ANSWER AT A TIME. `begin()` on a key that is already being built does not start a second build: it
//   hands back the in-flight promise, and the second caller writes THAT answer. A poll that arrives during a 54 s read
//   waits 54 s; it never adds a second 54 s read to the same loop.
//
//   A REPEAT INSIDE THE WINDOW IS FREE. `begin()` on a key whose last answer is younger than the key's TTL hands back
//   the text that was written, so the nineteen duplicate polls a burst of tabs produces cost one stringify, not
//   nineteen scans.
//
//   A WRITE CLEARS EVERYTHING. A cached read is only ever a statement about the store as it was; a POST that moves the
//   store must not be answered with the pre-write body on the next tick. `noteWrite()` drops every entry and bumps a
//   generation, so a build that was already running when the write landed cannot commit its now-old answer.
//
//   BOUNDED BOTH WAYS. Entries are capped by count and by total bytes, oldest first. A 2.8 MB queue answer is worth
//   keeping; a hundred of them are not.
//
// WHAT IT IS NOT: a cache of the board snapshot. `/api/state` already has one with precise, generation-based
// invalidation (lib/snapshot-cache.js) and is not in this table. This is for the reads whose cost is a scan of a store
// file or a fold over one, which have no generation to invalidate them by.
//
// Pure on purpose: no routes, no store, no clock of its own. `now` is injected so a test can drive the TTL without a
// sleep, and the caller owns the route table so this module never guesses which reads are safe to answer twice.
export function createReadCache({ now = () => Date.now(), maxEntries = 128, maxBytes = 24 * 1024 * 1024, routes = {}, log = null } = {}) {
  const ttls = new Map(Object.entries(routes).map(([route, ms]) => [String(route), Math.max(0, Number(ms) || 0)]));
  // One entry per key: the text the route wrote and the instant it wrote it.
  const entries = new Map(); // key -> { text, at, ttl, bytes, token }
  // One record per key being built right now. The first caller's capture resolves it; every waiter writes the answer.
  const flying = new Map(); // key -> { promise, resolve, startedAt, token, generation }
  let generation = 0;
  let tokenSeq = 0;
  let bytesHeld = 0;
  const stats = { hits: 0, joins: 0, misses: 0, stored: 0, expired: 0, dropped: 0, writes: 0, skippedLarge: 0, abandoned: 0 };

  const ttlOf = (route) => (ttls.has(String(route)) ? ttls.get(String(route)) : null);
  const keyOf = (route, url) => `${route}${url && url.search ? String(url.search) : ""}`;

  function drop(key) {
    const held = entries.get(key);
    if (!held) return;
    bytesHeld -= held.bytes;
    entries.delete(key);
  }

  // Oldest first: insertion order is the order they were stored, and a read entry is replaced on each rebuild, so the
  // map's own order is "least recently written".
  function evict() {
    while (entries.size > maxEntries || bytesHeld > maxBytes) {
      const oldest = entries.keys().next();
      if (oldest.done) break;
      drop(oldest.value);
      stats.dropped += 1;
    }
  }

  function fresh(key) {
    const held = entries.get(key);
    if (!held) return null;
    if (held.ttl > 0 && now() - held.at < held.ttl) return held;
    if (held.ttl > 0) {
      // Expired: out of the map, so the next caller rebuilds rather than reading a stale body.
      drop(key);
      stats.expired += 1;
      return null;
    }
    return held;
  }

  return {
    /**
     * What this request should do, or null when the route is not in the table.
     *
     *   { kind: "hit", text, ageMs }   answer with this text, do not run the handler
     *   { kind: "join", promise, ageMs } await the promise; a string is the answer to write, null means the builder
     *                                    never answered (it failed, timed out, or a write landed) and the caller should
     *                                    try again
     *   { kind: "build", capture }     run the handler; hand its answer to `capture(code, text)` before writing it
     */
    begin(route, url, { waitMs = 30_000 } = {}) {
      const ttl = ttlOf(route);
      if (ttl === null) return null;
      const key = keyOf(route, url);
      const held = fresh(key);
      if (held) {
        stats.hits += 1;
        return { kind: "hit", text: held.text, ageMs: Math.max(0, now() - held.at) };
      }
      const other = flying.get(key);
      if (other && other.generation === generation) {
        stats.joins += 1;
        const startedAt = other.startedAt;
        // A WAITER IS BOUNDED. The builder is a request on the same event loop; if it dies without writing, this
        // promise must resolve rather than hold a socket open forever. On timeout the caller builds for itself.
        const promise = Promise.race([
          other.promise,
          new Promise((resolve) => {
            const timer = setTimeout(() => resolve(null), Math.max(1_000, Number(waitMs) || 30_000));
            if (typeof timer.unref === "function") timer.unref();
          }),
        ]);
        return { kind: "join", promise, ageMs: Math.max(0, now() - startedAt) };
      }
      stats.misses += 1;
      const token = ++tokenSeq;
      let settle = null;
      const promise = new Promise((resolve) => {
        settle = resolve;
      });
      const record = { promise, resolve: settle, startedAt: now(), token, generation };
      flying.set(key, record);
      // A BUILDER THAT NEVER WRITES MUST NOT HOLD THE KEY. A handler that answers by another door, a client that goes
      // away mid-scan, a route that throws before sendJson: each leaves the record with no capture call. The sweep
      // releases the waiters (they build for themselves) and lets the next poll start a build rather than join a
      // promise nothing will settle.
      const sweep = setTimeout(() => {
        if (flying.get(key) !== record) return;
        flying.delete(key);
        stats.abandoned += 1;
        if (record.resolve) record.resolve(null);
      }, Math.max(1_000, Number(waitMs) || 30_000));
      if (typeof sweep.unref === "function") sweep.unref();
      record.sweep = sweep;
      const capture = (code, text) => {
        // Only the builder's own answer may commit: a waiter before a second builder, or a build that outlived a write,
        // must not answer for a store it did not read.
        if (flying.get(key) !== record) return;
        flying.delete(key);
        if (record.sweep) clearTimeout(record.sweep);
        if (Number(code) !== 200 || typeof text !== "string") {
          stats.abandoned += 1;
          if (record.resolve) record.resolve(null);
          return;
        }
        if (generation !== record.generation) {
          stats.abandoned += 1;
          if (record.resolve) record.resolve(null);
          return;
        }
        // V8 strings occupy 2 bytes per UTF-16 code unit in memory.
        const bytes = text.length * 2;
        // TTL 0 means "coalesce, never cache": the callers who joined this read get the answer, and the next poll
        // builds again. No entry is kept, so `fresh()` can never hand out a body with no window on it.
        if (ttl === 0) {
          if (record.resolve) record.resolve(text);
          return;
        }
        if (bytes > maxBytes) {
          // A body too big to hold is still an answer for the callers who joined it; it just is not kept.
          stats.skippedLarge += 1;
          if (record.resolve) record.resolve(text);
          return;
        }
        drop(key);
        entries.set(key, { text, at: now(), ttl, bytes, token });
        bytesHeld += bytes;
        stats.stored += 1;
        evict();
        if (record.resolve) record.resolve(text);
      };
      return { kind: "build", capture };
    },

    /** A write moved the store: every answer held is now a statement about a store that no longer exists. */
    noteWrite() {
      generation += 1;
      stats.writes += 1;
      for (const key of [...entries.keys()]) drop(key);
      // The builders still running belong to the old generation; their capture refuses to commit, and their waiters
      // are released with null so they read the store themselves.
      for (const [key, record] of [...flying.entries()]) {
        flying.delete(key);
        if (record.sweep) clearTimeout(record.sweep);
        stats.abandoned += 1;
        if (record.resolve) record.resolve(null);
      }
    },

    /** The route table, for a diagnosis line: which reads are answered twice, and for how long. */
    table() {
      return Object.fromEntries([...ttls.entries()].sort((a, b) => a[0].localeCompare(b[0])));
    },

    stats() {
      return { ...stats, held: entries.size, bytesHeld, building: flying.size, generation };
    },
  };
}
