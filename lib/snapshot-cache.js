import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";

// A cached whole-board snapshot with precise, generation-based invalidation.
//
// Building the snapshot is expensive (300-585ms measured): it composes the store, jobs,
// approvals, assistant state, hosts, locks, releases, todos, descriptions and more. The board
// polls /api/state far more often than any of those change. This module returns the SAME object
// until something invalidates the generation, then rebuilds once and caches again.
//
// "Precise invalidation": the composition root bumps the generation on EVERY state-changing
// event (store emits and SSE broadcasts), and only then. A heartbeat - which writes no state -
// never invalidates, so the cache survives the quiet polls that are its whole reason to exist.
// On reconnect handleStream still sends this snapshot as a fresh `event: snapshot` frame, so the
// client's anti-entropy safety net and reconnect recovery are unchanged: a reconnecting client
// receives the current board because any change since its last frame already bumped the generation.
//
// THE FRAME THE LAST PROCESS ASSEMBLED (queue row 1312). A boot used to pay the whole assembly before it could answer:
// the first build after a restart measured 11023 ms on the live panel against a median of 1371 ms for every later one,
// because nothing was kept between builds or across a restart. `seedText` places the text the previous process wrote
// to the state directory (createSnapshotFile, below) as this cache's LAST text, under a generation that is never
// current, so `freshText()` answers null and every existing reader takes the ordinary stale-while-revalidate path into
// a background build. The text it answers carries `snapshotFrame: { cached, at, ageMs }` as its first key, so a reader
// can see the frame is the cached one and how old it is; the first text this process builds carries no such field.
// `at` is the frame's own build time and is what a reader measures the age from, never `ageMs` alone: a tab that
// attaches minutes into a boot would otherwise draw the age this boot measured then. `ageMs` is the fallback for a
// marker whose build time is unreadable, and a marker with neither is drawn as an unknown age, never as fresh
// (public/board-scaffold.js frameMarkerOf and frameStampOf are the page's half of this).
// The frame is written back through `persist` on every commit, and the file writer owns the throttle.
//
// Pure and synchronous: no store, no workers, no I/O. `build` is injected so tests can drive it
// with a synthetic counter and clock (no private stores, no live service). `persist` is the one
// injected effect, and a writer that throws is caught: it can make the next boot slower, never a
// read wrong.
export function markCachedFrame(text, { at = null, ageMs = null } = {}) {
  // The frame is five megabytes and a parse/stringify round trip would cost the very build this module exists to
  // avoid, so the marker is cut into the bytes: `JSON.stringify` wrote a string that begins with `{`, and one
  // character in is exactly after that brace. V8 keeps `text.slice(1)` and template concat as SlicedString/ConsString.
  if (typeof text !== "string" || text[0] !== "{") return text;
  if (text.startsWith('{"snapshotFrame":')) return text;
  return `{"snapshotFrame":${JSON.stringify({ cached: true, at, ageMs })},${text.slice(1)}`;
}

// How many times one synchronous text build may be rebuilt after a change overtook it (queue row 1423). One retry is
// what a store write inside the assembly costs; the third is the allowance for that retry being overtaken too. A build
// that is still being overtaken after this answers the newest text it made and claims nothing (`freshText()` null), so
// a broken store costs a rebuild and never a wrong frame.
const TEXT_BUILD_ATTEMPTS = 3;

export function createSnapshotCache({
  build,
  // THE SAME BUILD, IN MORE THAN ONE TURN (queue row 1641). The object build is the panel's longest synchronous
  // stretch (688-924 ms measured on the live board), so the async text path may hand it a `buildAsync` that yields
  // between its own phases. `build` stays the synchronous twin: a caller that has no async build (a test, a small
  // store) is unchanged, and the two must return the same shape - `textAsync` and `text` are the same bytes either way.
  buildAsync = null,
  now = () => Date.now(),
  serialize = (v) => JSON.stringify(v),
  // THE SYNCHRONOUS TWIN of `serialize`, for the reads that cannot wait: `text()` is the answer a write's own push and
  // the boot's first read take, and it used to call JSON.stringify itself. A caller that assembles the text in parts
  // (lib/frame-parts.js) hands the same function to both, so a frame is the same bytes whichever path built it.
  assemble = null,
  persist = null,
} = {}) {
  if (typeof build !== "function") throw new Error("createSnapshotCache needs a build() function");
  // One function for both text paths when the caller assembles in parts; the built-in stringify when it does not.
  const assembleText = typeof assemble === "function" ? assemble : (value) => JSON.stringify(value);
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
  // THE LAST FRAME THIS PROCESS BUILT, kept beside the text it came from (lastFrame, below). `textCached` is the
  // answer while it exists - current or stale - so this is consulted only when a drop has taken that answer away,
  // which is the one case where a read had to build the whole board on the request's own turn.
  let lastBuilt = null; // { text, builtAt }
  let lastFrameMarked = null; // { source, at, ageMs, text } - memoized so repeated reads avoid re-marking the same instant
  // True between a read answered from `lastFrame()` and the build that replaces it: the composition root reads it to
  // know the fresh text must be pushed to the tabs drawing the frame.
  let frameServedFlag = false;
  // Bumped by dropText(). A build captures the epoch it started in and refuses to commit across a drop, because the
  // drop was a statement that the pre-change board must not be answered at all.
  let textEpoch = 0;
  // The frame the previous process persisted (createSnapshotFile), while this process has built nothing of its own:
  // { text, at, ageMs }. Its text sits in `textCached` under a generation that is never current.
  let seeded = null;
  // THE TEXT THE LAST DROP TOOK AWAY, kept as the base a write may splice its own part into (queue row 1365):
  // { generation, text }, or null. It is not answerable as a frame - `textCached` is what a read answers - and a full
  // commit or a second drop replaces it. Nothing but `adoptPatched` reads it.
  let dropped = null;
  let textPatches = 0;
  // Builds a change overtook before they could be kept (queue row 1423): `textDiscarded` for the synchronous text path,
  // `buildDiscarded` for the object the assembly produced. Reported by /api/stats so a store that writes from inside
  // the assembly is visible as a number instead of as a slow board.
  let textDiscarded = 0;
  let buildDiscarded = 0;
  // THE BUILD TIMES, KEPT (queue row 1641). `lastBuildMs` answers "how slow was the last one"; a target stated as a p95
  // and a max needs the series. Bounded at 50 samples - the ring is a readout, not a history - and read out by
  // /api/stats so a harness can prove a phase without parsing logs.
  const BUILD_SAMPLES = 50;
  const buildTimes = [];
  function recordBuild(ms) {
    const value = Math.max(0, Math.round(ms));
    buildTimes.push(value);
    if (buildTimes.length > BUILD_SAMPLES) buildTimes.shift();
    return value;
  }
  function buildSummary() {
    if (!buildTimes.length) return { samples: 0, p50Ms: null, p95Ms: null, maxMs: null };
    const sorted = [...buildTimes].sort((a, b) => a - b);
    const at = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
    return { samples: sorted.length, p50Ms: at(0.5), p95Ms: at(0.95), maxMs: sorted[sorted.length - 1] };
  }

  // ONE COMMITTED TEXT. The fresh build's answer, whether it came from the synchronous `text()` or the chunked
  // `textAsync()`: it ends the seeded frame's life (from here on there IS a text this process built) and it is handed
  // to the state-directory writer, which decides on its own throttle whether it is worth a write.
  function commitText(gen, out, builtAt) {
    textCached = { generation: gen, text: out };
    // The frame a read may still answer with once a drop takes `textCached` away. The text is the one this build
    // produced - never a second assembly - and `builtAt` is the moment it was taken, which is what its age is
    // measured from.
    lastBuilt = { text: out, builtAt };
    lastFrameMarked = null;
    // A committed build IS the replacement a served frame was waiting for.
    frameServedFlag = false;
    seeded = null;
    // And it is the replacement a write's splice would have been: a patch that arrives after it is refused rather
    // than laid over bytes the build did not produce.
    dropped = null;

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
    // THE GENERATION THE BUILD STARTED AT (queue row 1423). `build()` is the composition's assembly over the live
    // stores, so a store write can reach this module from inside it and drop the text on its way through. A build that a
    // change overtook describes the board from BEFORE that change, and caching it under the generation the change left
    // would answer every later reader from a board that is wrong and says it is current. It is still returned - the
    // caller asked for a board and has no other one - but it is never KEPT as the current object.
    const gen = generation;
    const built = build();
    if (gen === generation) {
      const buildMs = recordBuild(now() - startedAt);
      cached = { generation: gen, value: built, builtAt: now(), buildMs };
    } else {
      buildDiscarded += 1;
    }
    return built;
  }

  // THE OBJECT, BUILT ACROSS TURNS. Same generation rule as `value()` - a build a change overtook is returned and never
  // kept - with `buildAsync` doing the work so the loop gets a turn inside it (queue row 1641). A cache with no
  // `buildAsync` falls back to the synchronous build, so every existing caller keeps its behaviour.
  async function valueAsync() {
    if (cached && cached.generation === generation) {
      hits += 1;
      return cached.value;
    }
    misses += 1;
    const startedAt = now();
    const gen = generation;
    const built = typeof buildAsync === "function" ? await buildAsync() : build();
    if (gen === generation) {
      const buildMs = recordBuild(now() - startedAt);
      cached = { generation: gen, value: built, builtAt: now(), buildMs };
    } else {
      buildDiscarded += 1;
    }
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
    //
    // A BUILD THAT A DROP OVERTOOK IS NOT THE FRAME THE NEXT READ ANSWERS (queue row 1423). This is the synchronous
    // path - the one the write's own commit (server.js commitSnapshotText), the write's full-frame push
    // (snapshotTextFresh) and the read's own fallback all take - and until this row it stamped nothing: it committed
    // whatever it had assembled under the LIVE generation. The assembly reads the panel's live stores (`snapshotBody`),
    // so a store write that reaches this module from inside the build drops the text on its way through, and the build
    // then finished and was committed as the CURRENT text for the generation the drop had just left: the read after the
    // write answered a board from before it, marked current, and `stateFrameText` stamped it with a sequence number
    // because `freshText()` said so. The build is stamped with the generation and the epoch it STARTED in and refused
    // across either move, exactly as `textAsync` already was (lib/snapshot-cache.js:159), and the refused attempt is
    // rebuilt so the answer describes the board the change left. A second and third attempt are allowed because the
    // change that overtook the first is the one the rebuild has to see; a build that can never finish answers with no
    // claim of being current (`freshText()` stays null) rather than with a wrong one.
    text() {
      let out = null;
      for (let attempt = 0; attempt < TEXT_BUILD_ATTEMPTS; attempt += 1) {
        if (attempt === 0 && textCached && textCached.generation === generation) {
          textHits += 1;
          return textCached.text;
        }
        textMisses += 1;
        const gen = generation;
        const epoch = textEpoch;
        const builtAt = now();
        out = assembleText(value());
        // Newest build wins, and nothing built before a drop may commit at all: the same two stamps textAsync carries.
        if (epoch === textEpoch && gen === generation && (!textCached || gen > textCached.generation)) {
          commitText(gen, out, builtAt);
          return out;
        }
        textDiscarded += 1;
      }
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
        // THE SYNC-ONLY CACHE KEEPS ITS SYNC REACH (queue row 1641). `await valueAsync()` would defer the serialize
        // below by a microtask even when there is no async build to await, and `textAsync` is documented to reach the
        // serializer on the caller's own turn - a test that gates two builds by hand is the reader of that promise.
        // A cache WITH `buildAsync` takes the object in more than one turn, which is the whole point; one without it
        // behaves exactly as it did before this row.
        const built = typeof buildAsync === "function" ? await valueAsync() : value();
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
    // THE FRAME A READ CAN STILL ANSWER WITH WHEN NOTHING ELSE IS LEFT (queue row 1345). A drop takes the answer away
    // because the board moved and the pre-change text must not be served as current; the read that follows has to answer
    // SOMETHING on its own turn, and building there is the whole board (1032 ms measured, /api/stats snapshot.lastBuildMs)
    // with every other request queued behind it. So the last text this process built is kept and answered here, marked
    // `snapshotFrame: { cached, at, ageMs }` at the head of the bytes: the client can see it is not current and how old
    // it is (public/board-scaffold.js frameMarkerOf), and the fresh build replaces it off the request's path.
    //
    // Answers null while `textCached` holds a text - current or stale-while - because there the read already has an
    // answer and this frame would only be a second, older one. `at` is the frame's own build time, which is what a
    // reader measures its age from; `ageMs` is the same age, for a reader that cannot parse `at`.
    lastFrame() {
      if (!lastBuilt) return null;
      if (textCached !== null) return null;
      const at = new Date(lastBuilt.builtAt).toISOString();
      const ageMs = Math.max(0, now() - lastBuilt.builtAt);
      if (
        lastFrameMarked &&
        lastFrameMarked.source === lastBuilt.text &&
        lastFrameMarked.at === at &&
        lastFrameMarked.ageMs === ageMs
      ) {
        return { text: lastFrameMarked.text, at, ageMs };
      }
      const text = markCachedFrame(lastBuilt.text, { at, ageMs });
      lastFrameMarked = { source: lastBuilt.text, at, ageMs, text };
      return { text, at, ageMs };
    },
    // A read that answered `lastFrame()` says so, so the composition root can push the fresh text to the tabs that are
    // drawing the frame instead of leaving them on it until an unrelated write happens. `commitText` and
    // `clearFrameServed` both end it.
    noteFrameServed() {
      frameServedFlag = true;
    },
    frameServed() {
      return frameServedFlag;
    },
    clearFrameServed() {
      frameServedFlag = false;
    },
    // PLACE THE FRAME THE LAST PROCESS PERSISTED (createSnapshotFile) as this cache's LAST text, before anything has
    // been built. The text carries the `snapshotFrame` marker, so a reader of it can see it is the cached frame and how
    // old it is; its generation is below the current one, so `freshText()` answers null and the first reader takes the
    // ordinary stale-while-revalidate path into a background build. Answers true when the frame was taken: an entry
    // with no text, or a cache that has already built a text this process, refuses it.
    seedText(entry = {}) {
      if (!entry || typeof entry.text !== "string" || !entry.text) return false;
      if (textCached && textCached.generation === generation) return false;
      const at = entry.at || null;
      const ageMs = Number.isFinite(Number(entry.ageMs)) ? Number(entry.ageMs) : null;
      const text = markCachedFrame(entry.text, { at, ageMs });
      seeded = { text, at, ageMs };
      textCached = { generation: -1, text };
      return true;
    },
    // The frame being served from disk, or null once this process has built one. `cachedFrameText()` is the bytes a
    // first paint can be written from without a build; `cachedFrame()` is the marker, for a log line or a readout.
    cachedFrame() {
      return seeded ? { cached: true, at: seeded.at, ageMs: seeded.ageMs } : null;
    },
    cachedFrameText() {
      return seeded ? seeded.text : null;
    },
    // The last text built, whatever generation it describes - the stale-while-revalidate answer.
    lastText() {
      return textCached ? textCached.text : null;
    },
    // THE TEXT THE LAST DROP TOOK AWAY, which a write may splice its own part into (queue row 1365). Null once a build
    // has committed over it. Nothing answers a read with this: `adoptPatched` is what turns a splice of it back into a
    // frame, and only while nothing else has committed.
    droppedText() {
      return dropped ? dropped.text : null;
    },
    // A WRITE'S PART, ADOPTED AS THE STALE-WHILE ANSWER. The caller has taken `droppedText()` and replaced the bytes of
    // the top-level keys it knows it changed (lib/frame-parts.js `withKeys`); this puts that text where the dropped one
    // was, under the DROPPED generation. That is the point of it: the frame is not claimed as current, so `freshText()`
    // answers null, the read that follows answers this text and schedules the ordinary rebuild, and the refresh floor
    // still replaces the whole board inside its window. Nothing is built here, and no build time is invented: `lastBuilt`
    // keeps the last frame this process really built, which is the time a served frame's age is measured from.
    //
    // Refused, each because there is no base to splice into: no drop has happened, a build has committed since the
    // drop, or the text is not a frame. A write refused here falls back to the whole build it used to pay.
    adoptPatched(text) {
      if (!dropped) return false;
      if (textCached !== null) return false;
      if (typeof text !== "string" || !text) return false;
      textCached = { generation: dropped.generation, text };
      // The parsed twin belongs to the bytes it was parsed from, never to a frame that replaced them.
      if (parsedCached && parsedCached.text !== text) parsedCached = null;
      textPatches += 1;
      // NOT persisted to the state directory: the refresh floor's build follows within three seconds, and that build is
      // the one worth a write - this text is the board that was already there, plus the part the write changed.
      return true;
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
      // THE TEXT THE DROP TAKES AWAY IS KEPT, as the base a write may splice its own part into (queue row 1365). It is
      // not answerable - the line below still takes it out of `textCached` - so the drop keeps its meaning; what it
      // adds is that a write which knows what it changed can hand the read that follows a frame carrying that change
      // without building the whole board on its own turn. The seeded frame is excluded: it is the last process's
      // board, and a change arriving before this process has built anything must not turn the boot into an assembly.
      if (textCached && !seeded) dropped = { generation: textCached.generation, text: textCached.text };
      // THE SEEDED FRAME STAYS. A drop means "the board this process built before a change must not be answered", and
      // a frame from the last process is not that board: it is the boot's first paint, marked cached with its age, and
      // it only answers while this process has built nothing. Clearing it would let a routine boot-time change (the
      // round name index's onChange drops both texts) delete the first paint before any reader saw it. Once this
      // process commits a text the frame is gone and a drop behaves exactly as it always did.
      if (!seeded) textCached = null;

      textPending = null;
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
        // How many frames were produced by splicing a write's part into the dropped text instead of by building the
        // board (queue row 1365), and the generation the answerable text describes - the two halves of the claim that
        // a serve is stale-while rather than current.
        textPatches,
        textGeneration: textCached ? textCached.generation : null,
        // The builds a change overtook and that were rebuilt instead of committed (queue row 1423), and the object
        // builds it refused to keep. Zero on a board whose assembly writes nothing.
        textDiscarded,
        buildDiscarded,
        parsedHits,
        parsedMisses,
        lastBuildMs: cached ? cached.buildMs : null,
        // THE SERIES A p95 TARGET IS PROVEN FROM (queue row 1641): the last 50 object builds, so a phase can be quoted
        // as p50/p95/max instead of "the last one was N ms".
        builds: buildSummary(),
        lastBuiltAt: cached ? new Date(cached.builtAt).toISOString() : null,
        // The frame from the last process, while it is the answer: /api/diagnostics reports it so a reader can tell a
        // boot that painted from disk from one that built.
        seeded: seeded ? { at: seeded.at, ageMs: seeded.ageMs } : null,
        // THE LAST FRAME THIS PROCESS BUILT, for the diagnostics read: whether a read can still be answered from it and
        // how old it is. `frameServed` says a read has been answered from it since the last commit, which is the flag
        // that makes the refresh push its replacement.
        builtAt: lastBuilt ? new Date(lastBuilt.builtAt).toISOString() : null,
        frameAgeMs: lastBuilt ? Math.max(0, now() - lastBuilt.builtAt) : null,
        frameServed: frameServedFlag,
      };
    },
  };
}

// THE BOARD THE LAST SUCCESSFUL BUILD ASSEMBLED, ON DISK (queue row 1312).
//
// WHAT THIS IS FOR. `snapshotBody` assembles the live stores from scratch on every build, so nothing is kept between
// builds or across a restart, and the FIRST build after a boot measured 11023 ms on the live panel (median 1371 ms for
// every later one). A reader waits for it, because the boot's own first paint is that build. The repository already
// solves this shape twice: `state/tree-cache.json` and `state/initiatives-cache.json` are written when their data
// changes and read at boot. This is the same idea for the assembled snapshot: the text is written on a throttle, read
// once at boot, and `seedText` above serves it as the first paint while the fresh build runs behind it.
//
// WHAT IS WRITTEN, and why it is not JSON. The snapshot is already a five megabyte string by the time it is worth
// saving, so wrapping it in a JSON document would escape every quote in it and pay the parse twice on the way back. The
// file is ONE HEADER LINE and then the snapshot text, byte for byte:
//
//   {"version":1,"at":"2026-12-20T06:11:28.000Z","bytes":5015192}
//   {"generatedAt":"2026-12-20T06:11:28.000Z","tookMs":1371,...}
//
// A READ THAT CANNOT TRUST THE FILE ANSWERS null, never a fragment. Five checks stand between the file and the first
// paint: the header line parses, its `version` is this module's, its `bytes` equals the text that follows, the text
// parses as the board's own shape, and its `generatedAt` agrees with the header's `at` within a second. A file older
// than SNAPSHOT_FILE_MAX_AGE_MS is refused too: a whole board that old is a different board. A file that fails any of
// them is IGNORED, the reason is logged, and the boot does its ordinary build, because a wrong first paint is worse
// than a slow one.
//
// THE WRITE IS THROTTLED, and the throttle is a time window rather than a count. A build costs 0.6-1.4 s and the text
// is about five megabytes, so a write per build would put five megabytes on the disk every time the board moves: at
// the panel's 3 s refresh floor that is up to 1,200 writes and roughly 6 GB an hour, to save a boot that happens twice
// a day. SNAPSHOT_WRITE_INTERVAL_MS is 120 s, so the file is never more than two minutes behind the board, which is far
// below the 11 s the boot used to block on. A board that does not change writes NOTHING (the text is compared first),
// and a change the interval refuses is held and written by a timer when the interval expires, so a board that moves
// once and then goes quiet cannot leave the file hours old.
export const SNAPSHOT_FILE_VERSION = 1;
export const SNAPSHOT_WRITE_INTERVAL_MS = 120_000;
export const SNAPSHOT_FILE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const SNAPSHOT_HEADER_END = "\n";

// One line of header, then the snapshot text unchanged. `bytes` is what makes a truncation exact rather than a guess.
function encodeSnapshot(text, at) {
  const header = JSON.stringify({ version: SNAPSHOT_FILE_VERSION, at, bytes: Buffer.byteLength(text, "utf8") });
  return `${header}${SNAPSHOT_HEADER_END}${text}`;
}

// A torn, truncated or hand-edited file must not reach a reader, so every check here is a refusal and not a repair.
function decodeSnapshot(body, { now, maxAgeMs }) {
  const cut = body.indexOf(SNAPSHOT_HEADER_END);
  if (cut < 0) return { error: "no header line" };
  let header = null;
  try {
    header = JSON.parse(body.slice(0, cut));
  } catch {
    return { error: "the header is not JSON" };
  }
  if (!header || typeof header !== "object") return { error: "the header is not an object" };
  const version = Number(header.version) || 0;
  if (version !== SNAPSHOT_FILE_VERSION) {
    return { error: `format version ${version} is not ${SNAPSHOT_FILE_VERSION}` };
  }
  const text = body.slice(cut + 1);
  const bytes = Number(header.bytes);
  const actual = Buffer.byteLength(text, "utf8");
  if (!Number.isFinite(bytes) || actual !== bytes) {
    return { error: `the text is ${actual} bytes and the header says ${header.bytes}` };
  }
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: "the snapshot text is not JSON (a torn or truncated write)" };
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.projects) || typeof parsed.generatedAt !== "string") {
    return { error: "the snapshot text does not have the board's shape" };
  }
  const at = Date.parse(String(header.at || ""));
  if (!Number.isFinite(at)) return { error: "the header carries no readable build time" };
  const stamped = Date.parse(parsed.generatedAt);
  if (!Number.isFinite(stamped) || Math.abs(stamped - at) > 1000) {
    return { error: "the header's build time and the snapshot's own generatedAt disagree" };
  }
  const ageMs = Math.max(0, now - at);
  if (ageMs > maxAgeMs) {
    return { error: `it is ${Math.round(ageMs / 60000)} minute(s) old, past the ${Math.round(maxAgeMs / 60000)} minute limit` };
  }
  return { text, at, ageMs, bytes };
}

/**
 * The state-directory holder of the assembled board. `read()` answers the frame the last process wrote, or null with
 * the reason in `log`; `schedule(text, at)` is called after every committed snapshot text and decides from the throttle
 * and from whether the text moved at all whether this one is worth a write.
 */
export function createSnapshotFile({
  file = null,
  log = () => {},
  now = () => Date.now(),
  minIntervalMs = SNAPSHOT_WRITE_INTERVAL_MS,
  maxAgeMs = SNAPSHOT_FILE_MAX_AGE_MS,
} = {}) {
  let lastWriteAt = 0;
  let lastAttempted = null;
  let lastAt = null;
  let lastBytes = 0;
  let pending = null; // { text, at } - the newest text the throttle has not written yet
  let inFlight = null; // serialized async write promise
  let timer = null;
  let written = 0;
  let skippedUnchanged = 0;
  let skippedThrottle = 0;
  let failures = 0;

  // Write the pending text asynchronously without blocking the event loop. Serialized with `inFlight` so overlapping
  // schedules never race on the temp file; if a newer snapshot lands mid-write, the loop drains it before resolving.
  // The write is atomic (a temp file beside it, then a rename), so a reader never sees half a document.
  function flush() {
    if (inFlight) return inFlight;
    if (!pending) return Promise.resolve(false);
    inFlight = (async () => {
      let wrote = false;
      while (pending) {
        const { text, at } = pending;
        pending = null;
        try {
          await mkdir(path.dirname(file), { recursive: true });
          const tmp = `${file}.${process.pid}.tmp`;
          const body = encodeSnapshot(text, at);
          await writeFile(tmp, body, "utf8");
          await rename(tmp, file);
          lastWriteAt = now();
          lastAt = at;
          lastBytes = text.length;
          written += 1;
          wrote = true;
        } catch (err) {
          // A cache that cannot be written is a slower first paint, never a broken board: the next build tries again.
          failures += 1;
          log(`snapshot cache: could not write ${file} (${String((err && err.message) || err)}) - the next build retries`);
          break;
        }
      }
      return wrote;
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  // Synchronous atomic write for process exit (shutdown). Uses a distinct temp suffix so it never collides with an
  // in-flight async write.
  function flushSync() {
    if (!pending || !file) return false;
    const { text, at } = pending;
    pending = null;
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.sync.tmp`;
      const body = encodeSnapshot(text, at);
      writeFileSync(tmp, body, "utf8");
      renameSync(tmp, file);
      lastWriteAt = now();
      lastAt = at;
      lastBytes = text.length;
      written += 1;
      return true;
    } catch (err) {
      failures += 1;
      log(`snapshot cache: could not write ${file} (${String((err && err.message) || err)}) - the next build retries`);
      return false;
    }
  }

  // A THROTTLED CHANGE IS NOT DROPPED. Without this a board that moved once and then went quiet would leave the file at
  // whatever the last permitted write held, which is the "old file" case arriving by the back door. The timer fires when
  // the interval expires and writes the newest text the whole time; it is unref'd, so a quiet panel still exits.
  function arm() {
    if (timer || !pending) return;
    const wait = Math.max(25, minIntervalMs - (now() - lastWriteAt));
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, wait);
    if (typeof timer.unref === "function") timer.unref();
  }

  return {
    file,
    read() {
      if (!file || !existsSync(file)) return null;
      let body = "";
      try {
        body = readFileSync(file, "utf8");
      } catch (err) {
        log(`snapshot cache: could not read ${file} (${String((err && err.message) || err)}) - the first paint waits for a fresh build`);
        return null;
      }
      const answer = decodeSnapshot(body, { now: now(), maxAgeMs });
      if (answer.error) {
        log(`snapshot cache: ${file} ignored (${answer.error}) - the first paint waits for a fresh build`);
        return null;
      }
      return { text: answer.text, at: new Date(answer.at).toISOString(), ageMs: answer.ageMs, bytes: answer.bytes };
    },
    // Called for EVERY committed snapshot text. A repeat of the newest text is refused before the window is consulted,
    // so a quiet board costs nothing at all rather than one skipped decision per build.
    schedule(text, at = new Date(now()).toISOString()) {
      if (!file || typeof text !== "string" || !text) return false;
      if (text === lastAttempted) {
        skippedUnchanged += 1;
        return false;
      }
      lastAttempted = text;
      pending = { text, at };
      if (!lastWriteAt || now() - lastWriteAt >= minIntervalMs) return flush();
      skippedThrottle += 1;
      arm();
      return false;
    },
    // Write the pending text asynchronously now, whatever the interval says.
    flush,
    // Write the pending text synchronously now (for process exit).
    flushSync,
    stats() {
      return {
        file: file || null,
        minIntervalMs,
        maxAgeMs,
        written,
        skippedUnchanged,
        skippedThrottle,
        failures,
        pendingBytes: pending ? pending.text.length : 0,
        timerArmed: Boolean(timer),
        lastWriteAt: lastWriteAt ? new Date(lastWriteAt).toISOString() : null,
        lastAt,
        lastBytes,
      };
    },
  };
}
