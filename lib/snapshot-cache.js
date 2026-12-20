// A cached whole-board snapshot with precise, generation-based invalidation.
//
// Building the snapshot is expensive (300-585ms measured): it composes the store, jobs,
// approvals, assistant state, hosts, locks, releases, todos, descriptions and more. The board
// polls /api/state far more often than any of those change. This module returns the SAME object
// until something invalidates the generation, then rebuilds once and caches again.
//
// THE FRAME THE LAST PROCESS BUILT (queue row 1312). `seedPersisted` places the text a previous process wrote to the
// state directory (lib/snapshot-persist.js) as this process's LAST text before anything is built. It is never
// "fresh": its generation is below the current one, so `freshText()` answers null, a reader gets it from `lastText()`
// and the ordinary stale-while-revalidate path schedules the build behind it - which is exactly the behaviour the
// row asks for, with no second code path for the boot. The text it answers carries `snapshotFrame: { cached, at,
// ageMs }` as its first key, so a reader can see the frame is the cached one and how old it is; the next build's
// text does not carry the field at all. A drop leaves the frame in place while this process has built nothing (a
// boot-time change must not delete a first paint no reader has seen), and the first text this process builds ends it.
//
// "Precise invalidation": the composition root bumps the generation on EVERY state-changing
// event (store emits and SSE broadcasts), and only then. A heartbeat - which writes no state -
// never invalidates, so the cache survives the quiet polls that are its whole reason to exist.
// On reconnect handleStream still sends this snapshot as a fresh `event: snapshot` frame, so the
// client's anti-entropy safety net and reconnect recovery are unchanged: a reconnecting client
// receives the current board because any change since its last frame already bumped the generation.
//
// THE MARKER A CACHED FRAME CARRIES. Inserted as the JSON object's first key rather than re-serialized: the frame is
// five megabytes and a `JSON.parse` + `JSON.stringify` round trip would cost the build this module exists to avoid.
// The text is the string `JSON.stringify` wrote, so it begins with `{` and cutting one character in is exact JSON.
export function markCachedFrame(text, { at, ageMs }) {
  if (typeof text !== "string" || text[0] !== "{") return text;
  const frame = JSON.stringify({ cached: true, at, ageMs });
  return `{"snapshotFrame":${frame},${text.slice(1)}`;
}

// Pure and synchronous: no store, no workers, no I/O. `build` is injected so tests can drive it
// with a synthetic counter and clock (no private stores, no live service).
export function createSnapshotCache({ build, now = () => Date.now(), serialize = (v) => JSON.stringify(v), persist = null } = {}) {
  if (typeof build !== "function") throw new Error("createSnapshotCache needs a build() function");
  let generation = 0;
  let cached = null; // { generation, value, builtAt, buildMs }
  let hits = 0;
  let misses = 0;
  let invalidations = 0;
  let textCached = null; // { generation, text }
  let textHits = 0;
  let textMisses = 0;
  let textDrops = 0;
  let textPending = null; // { generation, promise } - one chunked build at a time
  let textYields = 0;
  let parsedCached = null; // { text, value } - the parsed twin of one built text (parsedText)
  let parsedHits = 0;
  let parsedMisses = 0;
  // Bumped by dropText(). A build captures the epoch it started in and refuses to commit across a drop, because the
  // drop was a statement that the pre-change board must not be answered at all.
  let textEpoch = 0;
  // The frame a previous process persisted (lib/snapshot-persist.js), while this process has not built one of its own:
  // { text, at, ageMs }. Its text is in `textCached` below with a generation that is never current, so every existing
  // reader path treats it as the stale text it is.
  let persisted = null;

  // One committed text: the fresh build's answer. It ends the persisted frame's life - from here on there IS a text
  // this process built, and the boot's cached frame must not be answered in its place - and it is handed to the
  // state-directory writer, which decides on its own throttle whether it is worth a write.
  function commitText(gen, out, builtAt) {
    textCached = { generation: gen, text: out };
    persisted = null;
    if (typeof persist === "function") {
      try {
        persist(out, new Date(builtAt).toISOString());
      } catch {
        /* a writer that throws is a slower next boot, never a failed read */
      }
    }
  }

  function value() {
    if (cached && cached.generation === generation) {
      hits += 1;
      return cached.value;
    }
    misses += 1;
    const startedAt = now();
    const built = build();
    cached = { generation, value: built, builtAt: now(), buildMs: Math.max(0, now() - startedAt) };
    return built;
  }

  return {
    invalidate() {
      generation += 1;
      invalidations += 1;
    },
    get() {
      return value();
    },
    // The snapshot as the string a caller would otherwise build for itself. `JSON.stringify` of a 3.6 MB board is
    // 0.6-1.3s of the panel's one event loop, and caching only the object meant every /api/state poll and every
    // stream connect paid it again. Same generation rule as the object: rebuilt only when the board changed.
    text() {
      if (textCached && textCached.generation === generation) {
        textHits += 1;
        return textCached.text;
      }
      textMisses += 1;
      const builtAt = now();
      const out = JSON.stringify(value());
      commitText(generation, out, builtAt);
      return out;
    },
    // THE SAME TEXT, BUILT IN SLICES. `serialize` may be the chunked writer (lib/json-chunks.js), in which case the
    // stringify yields to the event loop instead of holding it for seconds. One build at a time per generation: a
    // second caller waits on the first rather than starting a duplicate.
    //
    // A BUILD THAT RACED A CHANGE IS STILL THE FRESHEST TEXT THIS PROCESS HAS. It used to be thrown away whenever an
    // invalidation landed during the chunked stringify (`gen === generation`), and on a busy fleet one lands during
    // every build - 43,000 invalidations in 85 minutes on the live panel - so the text cache never committed at all.
    // /api/state then answered the last text it had ever managed to cache: 11 minutes old on the live board (generated
    // at 01:51:04 while the request was at 02:00), with a run that had settled at 01:23 still reading `running` in
    // its jobs pane while /api/jobs answered `done`. Keep the newest build; `freshText()` still reports it stale
    // (its generation is behind), so the next reader schedules another one instead of trusting it as current.
    async textAsync() {
      if (textCached && textCached.generation === generation) {
        textHits += 1;
        return textCached.text;
      }
      if (textPending && textPending.generation === generation) return textPending.promise;
      textMisses += 1;
      const gen = generation;
      const epoch = textEpoch;
      const promise = (async () => {
        const builtAt = now();
        const built = value();
        const out = await serialize(built);
        // Newest build wins: an older one finishing late must not overwrite a fresher text, and nothing built before
        // a drop may commit at all (dropText is the "the pre-change board must not be answered" signal).
        if (epoch === textEpoch && (!textCached || gen > textCached.generation)) commitText(gen, out, builtAt);
        return out;
      })();
      textPending = { generation: gen, promise };
      try {
        return await promise;
      } finally {
        if (textPending && textPending.promise === promise) textPending = null;
      }
    },
    // The text for the CURRENT generation, or null. A reader that gets null has a stale or absent cache and can
    // choose between building now and answering with lastText() while a build runs behind it.
    freshText() {
      return textCached && textCached.generation === generation ? textCached.text : null;
    },
    // Place the frame a previous process persisted (lib/snapshot-persist.js) as this cache's LAST text, before anything
    // has been built. The text carries the `snapshotFrame` marker (markCachedFrame), so a reader of it can see it is the
    // cached frame and how old it was; its generation is below the current one, so `freshText()` answers null and the
    // first reader takes the ordinary stale-while-revalidate path into a background build. Answers true when the frame
    // was taken: an entry with no text, or a cache that has already built a text this process, refuses it.
    seedPersisted(entry = {}) {
      if (!entry || typeof entry.text !== "string" || !entry.text) return false;
      if (textCached && textCached.generation === generation) return false;
      const frame = { cached: true, at: entry.at || null, ageMs: Number.isFinite(Number(entry.ageMs)) ? Number(entry.ageMs) : null };
      persisted = { ...frame, text: markCachedFrame(entry.text, frame) };
      textCached = { generation: -1, text: persisted.text };
      return true;
    },
    // The frame being served from disk, or null once this process has built one. `cachedFrameText()` is the bytes a
    // first paint can be written from without a build; `persistedFrame()` is the marker, for a log line or a header.
    persistedFrame() {
      return persisted ? { cached: true, at: persisted.at, ageMs: persisted.ageMs } : null;
    },
    cachedFrameText() {
      return persisted ? persisted.text : null;
    },
    // The last text built, whatever generation it describes - the stale-while-revalidate answer.
    lastText() {
      return textCached ? textCached.text : null;
    },
    // THE SAME BYTES, AS AN OBJECT. A lean reader is handed the board text it received and answered with a delta
    // measured against it (server.js streamSnapshotFrameFor). Parsing those bytes again for every attach is a
    // megabyte of work each time, and the text does not change until the board does, so the parse is kept beside the
    // text it came from and handed out again. `text` is the bytes the caller actually wrote; with no argument the
    // cache's own newest text is used. The pair is identity-matched on the string, so a rebuilt text never answers
    // with an older object.
    parsedText(text = null) {
      const target = text === null ? (textCached ? textCached.text : null) : text;
      if (target === null) return null;
      if (parsedCached && parsedCached.text === target) {
        parsedHits += 1;
        return parsedCached.value;
      }
      parsedMisses += 1;
      const value = JSON.parse(target);
      parsedCached = { text: target, value };
      return value;
    },
    // THE BOARD MOVED AND A READER MUST NOT BE CONTRADICTED ABOUT IT. Invalidation alone only says "a rebuild is
    // due": /api/state answers lastText() until one lands, so a submit that invalidates still hands the next poll the
    // pre-change board. A job's status leaving the live set is that kind of change (server.js `broadcastJobs`), and
    // it is rare enough to buy one inline build on the next read. The epoch makes a build already in flight unable
    // to bring the dropped text back.
    dropText() {
      textEpoch += 1;
      textPending = null;
      // The text goes - EXCEPT THE BOOT'S FRAME FROM DISK. A drop means "the board this process built before a change
      // must not be answered", and a frame from the last process is not that board: it is the boot's first paint, it
      // is marked cached with its age, and it only answers while this process has built nothing. Clearing it would let
      // a routine boot-time change (server.js's roundNameIndex.onChange drops both texts) delete the first paint before
      // any reader saw it - the feature not working, rather than a defect avoided. Once this process builds a text the
      // frame is gone and a drop behaves exactly as it always did.
      if (!persisted) textCached = null;
      // The parsed twin goes with the text: it is the dropped frame's object, and holding a megabyte of it would keep
      // the pre-change board alive in memory after the drop said not to answer with it.
      parsedCached = null;
      textDrops += 1;
    },

    textGeneration() {
      return textCached ? textCached.generation : null;
    },
    stats() {
      return {
        generation,
        cached: Boolean(cached),
        hits,
        misses,
        invalidations,
        textHits,
        textMisses,
        textDrops,
        textBuilding: Boolean(textPending),
        parsedHits,
        parsedMisses,
        lastBuildMs: cached ? cached.buildMs : null,
        lastBuiltAt: cached ? new Date(cached.builtAt).toISOString() : null,
        // The frame from the last process, while it is the answer: /api/diagnostics reports it so a reader can tell a
        // boot that painted from disk from one that built.
        persisted: persisted ? { at: persisted.at, ageMs: persisted.ageMs } : null,
      };
    },
  };
}
