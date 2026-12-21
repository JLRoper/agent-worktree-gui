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
  let builds = 0;
  let blobsBuilt = 0;
  let reused = 0;
  let fallbackBuilds = 0;
  let lastRebuilt = [];
  let lastMs = 0;

  function fallback(value) {
    fallbackBuilds += 1;
    blobsBuilt = 0;
    reused = 0;
    lastRebuilt = [];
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
      let wroteProjects = false;
      for (const key of Object.keys(value)) {
        if (key === "projects") {
          parts.push(`${jsonKey(key)}:${projectsText(projects, prints)}`);
          wroteProjects = true;
          continue;
        }
        const written = serialize(value[key]);
        if (written === undefined) continue;
        parts.push(`${jsonKey(key)}:${written}`);
      }
      // No `projects` key at all can only be a value this module does not understand: the fallback is the exact frame.
      if (!wroteProjects) {
        const text = fallback(value);
        lastMs = Date.now() - startedAt;
        return text;
      }
      lastMs = Date.now() - startedAt;
      return `{${parts.join(",")}}`;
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
        cachedProjects: held.size,
        cachedBytes,
      };
    },
  };
}
