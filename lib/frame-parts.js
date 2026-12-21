// THE FRAME AS PARTS (queue row 1352, plan item 1): one JSON blob per project, kept between builds and re-made only for
// the projects whose rows moved.
//
// WHY. A full snapshot on the live board is 6.0 MB over 132 projects, of which the projects are 4.4 MB, and the whole
// thing used to be serialised on every build - once a write, once a scan, once the refresh floor. The board is nearly
// always the same board: one project's rows moved and 131 did not. So the text is assembled from the blobs the last
// build already made, and only the moved projects are serialised again.
//
// THE INVALIDATION KEY IS THE PRINT LEDGER, AND NOTHING ELSE. Each project is re-made when the print of its own fields
// or of any of its rows moves, where a print is `snapshotRowPrints`'s own answer (lib/snapshot-delta.js,
// `rowFingerprint`) - the same comparison the delta path makes, so the frame and the delta cannot disagree about what a
// row is. A project this module cannot vouch for (a row with no print in the map, a project with no name, the same name
// twice) is re-serialised from the value rather than reused: a stale blob is a wrong board, and the cost of being wrong
// is not worth the bytes.
//
// A FULL REBUILD SITS BEHIND IT. `textFor(value)` with no prints, or a value that is not a project board, answers one
// whole `JSON.stringify` and does not touch the cache - the frame is then exactly what the panel always sent.
//
// WHAT IT DOES NOT DO. It does not build the snapshot OBJECT (server.js snapshotBody still assembles that whole) and it
// does not read the clock. It is a serialiser with a memory: no store, no socket, no timers, so a test drives it with two
// literals and a counting clock of its own.
//
// THE PRINT IS THE STRING, NOT A HASH. A 32-bit hash would halve the memory (the prints are 3.9 MB of the 6.0 MB frame,
// and one collision would reuse a blob that had moved), so the print strings are kept as they are. A board of 132
// projects costs about 4.4 MB of blobs plus 3.9 MB of prints beside the text the cache already holds.
//
// THE BYTES ARE THE BYTES. `{"a":1,"projects":[..],"b":2}` is assembled key by key in the object's own order, so the text
// is byte-identical to `JSON.stringify` of the same value - a key whose value `JSON.stringify` would drop is dropped
// here too. test/frame-parts.test.js holds the two to the same bytes.

const jsonKey = (key) => JSON.stringify(String(key));


// The project's own fields, in the order they sit in the object, without the rows: what the section head, the chip strip
// and the chart read. Cheap by construction - a project has a dozen scalars and a small summary object.
function fieldsPrint(project, serialize) {
  const out = [];
  for (const key of Object.keys(project)) {
    if (key === "worktrees") continue;
    const value = serialize(project[key]);
    // `undefined` is what JSON.stringify drops from an object, so it is not part of the bytes and not part of the print.
    if (value === undefined) continue;
    out.push(jsonKey(key), value);
  }
  return out.join("\u0000");
}

const samePrints = (a, b) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
};

/**
 * A serialiser with a per-project memory. `serialize` must be synchronous and JSON-compatible: it writes one project's
 * blob, one pane's value, and (in the fallback) the whole frame.
 */
export function createFrameParts({ serialize = (value) => JSON.stringify(value) } = {}) {
  if (typeof serialize !== "function") throw new Error("createFrameParts needs a serialize() function");
  // name -> { blob, fields, prints }. Replaced wholesale at the end of every assembled build, so a project that left the
  // board takes its blob with it and the memory is the board's own size.
  let held = new Map();
  // THE BYTES LAST ASSEMBLED, AND WHERE EACH TOP-LEVEL KEY SITS IN THEM (queue row 1365). A write that moved one key
  // does not need the board re-serialised: the text is assembled key by key, so that key's bytes can be replaced in
  // the text that already exists, at offsets recorded while it was written. `spans` is name -> { start, end }, where
  // `start` is the first character of the `"key":` token and `end` is one past the value's last character.
  //
  // PER INSTANCE, never module-wide: the panel keeps two of these (the full snapshot and the compact board), and a
  // shared layout would let one frame's offsets be spliced into the other's bytes. Replaced by the next assembled text
  // and readjusted by every splice, so an offset is never held against bytes it was not measured on: `withKeys` takes
  // the text and refuses anything that is not the layout's own.
  let lastLayout = null;
  let builds = 0;
  let blobsBuilt = 0;
  let reused = 0;
  let fallbackBuilds = 0;
  let lastRebuilt = [];
  let lastMs = 0;
  let splices = 0;

  function fallback(value) {
    fallbackBuilds += 1;
    blobsBuilt = 0;
    reused = 0;
    lastRebuilt = [];
    // No layout: a whole stringify leaves nothing this module measured, so `withKeys` has nothing to splice into.
    lastLayout = null;
    return serialize(value);
  }


  function projectsText(projects, prints) {
    const blobs = [];
    const next = new Map();
    const seen = new Set();
    lastRebuilt = [];
    blobsBuilt = 0;
    reused = 0;
    for (const project of projects) {
      if (!project || typeof project !== "object") {
        // Not a project: it cannot be keyed or vouched for, so it is written and not kept.
        const written = serialize(project);
        blobs.push(written === undefined ? "null" : written);
        continue;
      }
      const name = project.name === undefined || project.name === null ? "" : String(project.name);
      const rows = Array.isArray(project.worktrees) ? project.worktrees : null;
      const fields = fieldsPrint(project, serialize);
      const rowPrints = [];
      let vouched = Boolean(name) && rows !== null && !seen.has(name);
      if (vouched) {
        for (const row of rows) {
          const print = prints.get(`${name}::${row && row.path}`);
          if (print === undefined) {
            vouched = false;
            break;
          }
          rowPrints.push(print);
        }
      }
      if (name) seen.add(name);
      const prev = vouched ? held.get(name) : null;
      if (prev && prev.fields === fields && samePrints(prev.prints, rowPrints)) {
        blobs.push(prev.blob);
        reused += 1;
        next.set(name, prev);
        continue;
      }
      const blob = serialize(project);
      if (blob === undefined) {
        blobs.push("null");
        continue;
      }
      blobs.push(blob);
      blobsBuilt += 1;
      if (name) {
        lastRebuilt.push(name);
        next.set(name, { blob, fields, prints: rowPrints });
      }
    }
    held = next;
    return `[${blobs.join(",")}]`;
  }

  return {
    /**
     * The whole frame as text. `prints` is `snapshotRowPrints(snapshot)` - the ledger the delta path keeps - and it is
     * what decides, per project, whether the last blob still describes it.
     */
    textFor(value, { prints = null } = {}) {
      const startedAt = Date.now();
      builds += 1;
      lastRebuilt = [];
      blobsBuilt = 0;
      reused = 0;
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        const text = fallback(value);
        lastMs = Date.now() - startedAt;
        return text;
      }
      const projects = value.projects;
      if (!Array.isArray(projects) || !prints || typeof prints.get !== "function") {
        const text = fallback(value);
        lastMs = Date.now() - startedAt;
        return text;
      }
      const parts = [];
      const spans = new Map();
      let at = 1; // the first key's token starts just after the opening brace
      const write = (key, piece) => {
        spans.set(String(key), { start: at, end: at + piece.length });
        parts.push(piece);
        at += piece.length + 1; // the comma that follows it, when there is one
      };
      let wroteProjects = false;
      for (const key of Object.keys(value)) {
        if (key === "projects") {
          write(key, `${jsonKey(key)}:${projectsText(projects, prints)}`);
          wroteProjects = true;
          continue;
        }
        const written = serialize(value[key]);
        if (written === undefined) continue;
        write(key, `${jsonKey(key)}:${written}`);
      }
      // No `projects` key at all can only be a value this module does not understand: the fallback is the exact frame.
      if (!wroteProjects) {
        const text = fallback(value);
        lastMs = Date.now() - startedAt;
        return text;
      }
      const text = `{${parts.join(",")}}`;
      lastLayout = { text, spans };
      lastMs = Date.now() - startedAt;
      return text;
    },
    /**
     * THE WRITE'S OWN PART (queue row 1365): the same text with named top-level keys' bytes replaced by the JSON the
     * caller says they now are. Answers null - never a partial frame - when this module cannot vouch for the splice:
     * a text it did not assemble, a key the frame does not carry, a value that is not a JSON string. The layout moves
     * with the text, so the next splice starts from the bytes this one produced.
     *
     * `entries` is [key, json] pairs. The whole call is refused if any pair cannot be spliced: a caller that named two
     * parts must never be handed one of them silently missing.
     */
    withKeys(text, entries = []) {
      if (!lastLayout || typeof text !== "string" || !Array.isArray(entries) || !entries.length) return null;
      if (text !== lastLayout.text) return null;
      let next = text;
      const spans = new Map(lastLayout.spans);
      for (const entry of entries) {
        if (!Array.isArray(entry) || entry.length < 2) return null;
        const name = String(entry[0]);
        const json = entry[1];
        if (typeof json !== "string" || !json) return null;
        const span = spans.get(name);
        if (!span) return null;
        const piece = `${jsonKey(name)}:${json}`;
        next = next.slice(0, span.start) + piece + next.slice(span.end);
        const moved = piece.length - (span.end - span.start);
        // Every key after this one moves by the difference, which is what keeps the next splice exact.
        for (const [key, held] of spans) {
          if (held.start >= span.end) spans.set(key, { start: held.start + moved, end: held.end + moved });
        }
        spans.set(name, { start: span.start, end: span.start + piece.length });
      }
      lastLayout = { text: next, spans };
      splices += 1;
      return next;
    },
    /** The blob held for one project, or null: what a test reads to prove a project was not re-made. */
    blobFor(name) {
      const entry = held.get(String(name));
      return entry ? entry.blob : null;
    },
    clear() {
      held = new Map();
    },
    stats() {
      let cachedBytes = 0;
      for (const entry of held.values()) cachedBytes += entry.blob.length;
      return {
        builds,
        blobsBuilt,
        reused,
        fallbackBuilds,
        lastRebuilt: [...lastRebuilt],
        lastMs,
        // How many of this frame's texts were produced by splicing a write's part into the last one, rather than by
        // assembling the frame (queue row 1365), and the key spans the last assembled text carries.
        splices,
        layoutKeys: lastLayout ? [...lastLayout.spans.keys()] : [],
        cachedProjects: held.size,
        cachedBytes,
      };
    },
  };
}
