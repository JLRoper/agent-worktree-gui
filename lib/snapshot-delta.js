// ---- what a stream push has to say, once the reader already has the board ------------------------
// A full snapshot is ~4.4 MB on a board of 185 projects: every project row, every job transcript, the assistant,
// the settings. It is the right frame for a FIRST load - the page has nothing yet - and it is what the stream used
// to push after every write as well, because every one of the ~25 write sites called `broadcastSnapshot()`. Measured
// on the live panel: a `todo` edit sent 4.29 MB to every open tab, of which 1.95 MB was project rows the tab already
// held and 2.03 MB was job transcripts that had not changed at all.
//
// This module answers the narrow question that removes the repetition: given the state a client already has and the
// state now, what is the smallest frame that takes it from one to the other? It is pure - no store, no socket, no
// clock of its own - so a test can drive it with two literals, and it returns `null` when nothing changed at all so
// a push that would say nothing sends nothing.
//
// THE SHAPE, and why it is this shape. A delta is not "the snapshot minus a field"; it is the panes that changed
// plus the rows and cards that changed:
//
//   { delta: true, generatedAt,
//     assistant, approvals, remoteWrites, settings, hosts, paths, treeList, spawn, skipped, scanRoots, stats,
//                                                                   // only the keys whose value moved
//     projects: [{ name, added?, <project fields that moved> }],    // never `worktrees` - rows travel below
//     rows:     [{ project, row }],                                 // the rows whose content moved, whole
//     jobs:     [ <summary> ],                                      // the job cards whose content moved, whole
//     droppedRows:    [{ project, path }],
//     droppedProjects: [name],
//     droppedJobs:    [id] }
//
// A row that DID move travels whole rather than field by field: the page replaces a row object wholesale when a
// `row` frame arrives (public/render-projects.js placeRow), so a half row would be drawn as a row with holes. A job
// card travels whole for the same reason - `updateJob` merges one card, exactly as a `job` frame does.
//
// AGE, AND WHY IT IS NOT A CHANGE. Every todo item carries `ageMs`, computed as `now - at` at build time, and the
// board frame and the full snapshot are two builds a few hundred ms apart - so every row with a todo item differs
// between them by that one derived number and nothing else (measured: 189 of 190 such rows). Comparing it would
// re-send 900 KB of unchanged todo lists on every attach, so the comparison normalises it. The page's ages stay
// current another way: each row is re-read by the scanner on its own clock and arrives as a `row` frame, which is
// where a fresh age comes from, and a full /api/state read (the page's own anti-entropy) refreshes every row.
//
// The wire still carries the age, because the page draws it from the value (`todoAge(item.ageMs)`,
// public/board-scaffold.js:3451) and lib/todos.js is where it is computed; deleting it from the frame is a two-file
// change and not one this module may make. So the print normalises the age it is handed instead (zeroAgeValues).
const AGE_KEY_TEXT = '"ageMs":';
const QUOTE = 34;
const COMMA = 44;
const BACKSLASH = 92;
const LBRACE = 123;
const RBRACE = 125;
const LBRACKET = 91;
const RBRACKET = 93;

// The index of the first quote at or after `from` that is not escaped, or -1. `indexOf` does the scanning natively;
// the backward count only runs on a quote that follows a backslash (an even count leaves the quote unescaped).
function quoteAt(text, from) {
  let at = from;
  for (;;) {
    const q = text.indexOf('"', at);
    if (q < 0) return -1;
    let slashes = 0;
    for (let k = q - 1; k >= 0 && text.charCodeAt(k) === BACKSLASH; k -= 1) slashes += 1;
    if ((slashes & 1) === 0) return q;
    at = q + 1;
  }
}

// The index just past one JSON value that starts at `at`. JSON.stringify writes no whitespace, so `at` is the value's
// own first byte; a container is walked over its quotes and brackets only, never its contents.
function valueEnd(text, at) {
  const c = text.charCodeAt(at);
  if (c === QUOTE) {
    const close = quoteAt(text, at + 1);
    return close < 0 ? text.length : close + 1;
  }
  if (c === LBRACE || c === LBRACKET) {
    let depth = 0;
    let i = at;
    while (i < text.length) {
      const d = text.charCodeAt(i);
      if (d === QUOTE) {
        const close = quoteAt(text, i + 1);
        i = close < 0 ? text.length : close + 1;
        continue;
      }
      if (d === LBRACE || d === LBRACKET) depth += 1;
      else if (d === RBRACE || d === RBRACKET) {
        depth -= 1;
        if (depth === 0) return i + 1;
      }
      i += 1;
    }
    return text.length;
  }
  let i = at; // a number, true, false or null
  while (i < text.length) {
    const d = text.charCodeAt(i);
    if (d === COMMA || d === RBRACE || d === RBRACKET) break;
    i += 1;
  }
  return i;
}

// THE PRINT, IN ONE PASS OVER THE BYTES. The age is the one value the print must ignore, and the stringify that
// already ran is the only walk of the object this needs: rewrite the value after every `ageMs` key to 0 and stop.
// The rewrite is a substitution in JSON.stringify's own text, so the print keeps JSON.stringify's exact bytes (key
// order, escaping, toJSON, non-finite numbers) without reimplementing them - the reason this is a text pass and not a
// hand-rolled serializer. It replaces a clone-on-write walk of the whole value plus a SECOND full stringify, which
// every row carrying a todo paid (row 1834).
//
// WHICH `"ageMs":` IS A KEY. Every one of them, in text JSON.stringify wrote: a quote inside a string is always
// escaped (`\"`), so the quoted token the pattern starts at cannot sit inside a value, and a string VALUE beginning
// there would have to continue with `ageMs":` - whose quote would itself be escaped. The pattern is therefore a key
// by construction, and the search stays a native indexOf over the text instead of a walk over the value.
function zeroAgeValues(text) {
  let at = text.indexOf(AGE_KEY_TEXT);
  if (at < 0) return text;
  const parts = [];
  let copied = 0; // everything before this index is already in `parts`
  while (at >= 0) {
    const start = at + AGE_KEY_TEXT.length;
    const end = valueEnd(text, start);
    parts.push(text.slice(copied, start), "0");
    copied = end;
    at = text.indexOf(AGE_KEY_TEXT, end);
  }
  parts.push(text.slice(copied));
  return parts.join("");
}

// A value as a string that ignores the derived age. Two values with the same fingerprint are the same to a reader.
function fingerprint(value) {
  if (value === undefined) return "undefined";
  const raw = JSON.stringify(value);
  if (raw === undefined) return raw;
  return zeroAgeValues(raw);
}

// The identity a row's print is kept under. Local to this module (the wire carries project + path, or a whole row),
// so it never has to match the page's own key format.
const rowKey = (project, path) => `${project}::${path}`;

/** One row's print: what a client would have to be told before its row is out of date. */
export function rowFingerprint(row) {
  return fingerprint(row);
}

/** Every row's print in a snapshot, keyed the way `snapshotDelta`'s `printOf` expects. */
export function snapshotRowPrints(snapshot) {
  const out = new Map();
  for (const project of (snapshot && Array.isArray(snapshot.projects) ? snapshot.projects : [])) {
    for (const row of (Array.isArray(project.worktrees) ? project.worktrees : [])) out.set(rowKey(project.name, row.path), fingerprint(row));
  }
  return out;
}

// ---- the baseline a push keeps, instead of parsing the last frame again --------------------------
//
// WHAT THE PARSE WAS PAYING FOR. The push path kept the last frame as TEXT (`lastPushedText`) and parsed it again on
// the next write: a full multi-megabyte `JSON.parse` on the panel's one event loop, on every write (queue row 1273).
// The snapshot OBJECT cannot be kept instead - its rows are the store's own row objects, `stats` is the store's own
// stats object, and the decorators (withTodos, withReview, withLiveAgents) write onto them, so an old snapshot has
// already changed by the time the next build compares it, and the delta would answer "nothing moved" for a row that
// did, or for a stats readout the client never received.
//
// A BASELINE IS THE COMPARISON READ OUT OF A SNAPSHOT ONCE, while it is still true: a fingerprint per pane, per
// project field, per row and per job. It is stable by construction (strings cannot be mutated) and it is a fraction
// of the frame's size, and `snapshotDelta` answers from it exactly as it answered from a parsed frame -
// test/snapshot-delta.test.js holds both to the same bytes, with and without the row-print ledger.
export const BASELINE_MARK = "wagSnapshotBaseline";

/**
 * The stable baseline of one snapshot value: what a later `snapshotDelta` needs to compare against, and nothing else.
 * `rowPrints` is `snapshotRowPrints(snapshot)` when the caller already computed it - the push path does, for the
 * ledger - so the rows are fingerprinted once instead of twice.
 */
export function snapshotBaseline(snapshot, { rowPrints = null } = {}) {
  const baseline = { [BASELINE_MARK]: true, panes: {}, projects: [], jobs: [] };
  if (!snapshot || typeof snapshot !== "object") return baseline;
  for (const key of Object.keys(snapshot)) {
    if (key === "projects" || key === "jobs" || key === "generatedAt") continue;
    baseline.panes[key] = fingerprint(snapshot[key]);
  }
  for (const project of Array.isArray(snapshot.projects) ? snapshot.projects : []) {
    if (!project || typeof project !== "object") continue;
    const fields = {};
    for (const key of Object.keys(project)) {
      if (key === "worktrees" || key === "name") continue;
      fields[key] = fingerprint(project[key]);
    }
    const rows = [];
    for (const row of Array.isArray(project.worktrees) ? project.worktrees : []) {
      if (!row) continue;
      const print = rowPrints ? rowPrints.get(rowKey(project.name, row.path)) : null;
      rows.push({ path: row.path, print: print === undefined || print === null ? fingerprint(row) : print });
    }
    baseline.projects.push({ name: project.name, fields, rows });
  }
  for (const job of Array.isArray(snapshot.jobs) ? snapshot.jobs : []) baseline.jobs.push({ id: job && job.id, print: fingerprint(job) });
  return baseline;
}

const isBaseline = (value) => Boolean(value && typeof value === "object" && value[BASELINE_MARK] === true);
// A pane or field the baseline never saw is "undefined" to the comparison, which is exactly what `fingerprint` says
// about a key that is not there in the full-frame form of the same comparison.
const storedPrint = (map, key) => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : "undefined");

// The smallest frame that takes a client from `prev` to `next`, or null when it is already there.
//
// `prev` may be null (a client that has nothing yet): every pane, every project field and every row is then part
// of the answer. That case is still legal and still smaller than the full frame for one reason only - the client
// that asked for it already applied the board frame (projects, settings, hosts, tree list), so what is left is the
// decorators. See lib/http/transport.js.
//
// `printOf` (optional) is the ledger of row prints the clients ACTUALLY HOLD - the last row each path was told, from
// a snapshot frame, a delta or a `row` frame of its own. A row whose print is unchanged has already reached the
// client by another route and is not sent again: on a board being scanned, that is what keeps a push to the one row
// an edit touched instead of the few hundred a scan re-read in the same minute. Without it the comparison falls back
// to `prev`'s rows, which is correct but re-sends everything a scan has said since the last push.
export function snapshotDelta(prev, next, { printOf = null, rowPrints = null } = {}) {
  if (!next || typeof next !== "object") return null;
  // `prev` is either a snapshot a caller parsed itself or the BASELINE a push kept (snapshotBaseline): the same
  // questions are asked of both, and the answer is identical (test/snapshot-delta.test.js proves the bytes).
  const base = isBaseline(prev) ? prev : null;
  const out = { delta: true, generatedAt: next.generatedAt || new Date().toISOString() };
  let changed = false;

  // The panes. `projects` and `jobs` are the two handled structurally below; generatedAt is the frame's own stamp.
  for (const key of Object.keys(next)) {
    if (key === "projects" || key === "jobs" || key === "generatedAt") continue;
    if (!prev || (base ? storedPrint(base.panes, key) : fingerprint(prev[key])) !== fingerprint(next[key])) {
      out[key] = next[key];
      changed = true;
    }
  }

  const before = new Map();
  if (base) for (const project of base.projects) before.set(project.name, project);
  else for (const project of prev && Array.isArray(prev.projects) ? prev.projects : []) before.set(project.name, project);
  const after = new Map();
  for (const project of Array.isArray(next.projects) ? next.projects : []) after.set(project.name, project);

  // One project field's stored print, whichever form `old` is in.
  const oldFieldPrint = (old, key) => (base ? storedPrint(old.fields, key) : fingerprint(old[key]));

  const projects = [];
  const rows = [];
  const droppedRows = [];
  for (const [name, project] of after) {
    const old = before.get(name) || null;
    // The project's own fields (its totals, its activity, its empty flag): `worktrees` is the row list and travels
    // as rows, so it is neither compared nor copied here.
    const fields = { name };
    let touched = false;
    for (const key of Object.keys(project)) {
      if (key === "worktrees" || key === "name") continue;
      if (!old || oldFieldPrint(old, key) !== fingerprint(project[key])) {
        fields[key] = project[key];
        touched = true;
      }
    }
    const oldRows = new Map(); // path -> its print, whichever form `old` is in
    if (old) {
      if (base) for (const stored of old.rows) oldRows.set(stored.path, stored.print);
      else for (const row of Array.isArray(old.worktrees) ? old.worktrees : []) if (row) oldRows.set(row.path, fingerprint(row));
    }
    const newRows = new Map();
    for (const row of Array.isArray(project.worktrees) ? project.worktrees : []) newRows.set(row.path, row);
    for (const [path, row] of newRows) {
      const pre = rowPrints ? rowPrints.get(rowKey(name, path)) : undefined;
      const print = pre !== undefined ? pre : fingerprint(row);
      const held = printOf ? printOf.get(rowKey(name, path)) : undefined;
      const was = held !== undefined ? held : oldRows.has(path) ? oldRows.get(path) : null;
      if (was !== print) rows.push({ project: name, row });
    }
    for (const path of oldRows.keys()) {
      if (newRows.has(path)) continue;
      droppedRows.push({ project: name, path });
      touched = true;
    }
    // A project the client has never been told about: its section has to be BUILT, not merged, so the flag travels
    // (the page answers it with renderAll). Its rows are all in `rows`, because every one of them is new.
    if (!old) {
      fields.added = true;
      touched = true;
    }
    if (touched) projects.push(fields);
  }

  // THE JOB PANE, ONE CARD AT A TIME. `jobs` is a list of summaries the page replaces wholesale, so a push that
  // carried it would re-send every transcript on the board (1.13 MB measured on 74 cards) to say that one todo item
  // moved. The summaries travel as the changed ones only, the same way rows do; the page's own `job` frame already
  // merges one card, so this is a shape it can apply without a rebuild.
  if (Array.isArray(next.jobs)) {
    const beforeJobs = new Map(); // id -> its print
    if (base) for (const job of base.jobs) beforeJobs.set(job.id, job.print);
    else for (const job of prev && Array.isArray(prev.jobs) ? prev.jobs : []) beforeJobs.set(job.id, fingerprint(job));
    const afterJobs = new Map();
    for (const job of next.jobs) afterJobs.set(job.id, job);
    const jobList = [];
    for (const [id, job] of afterJobs) {
      if (!beforeJobs.has(id) || beforeJobs.get(id) !== fingerprint(job)) jobList.push(job);
    }
    const goneJobs = [...beforeJobs.keys()].filter((id) => !afterJobs.has(id));
    if (jobList.length) {
      out.jobs = jobList;
      changed = true;
    }
    if (goneJobs.length) {
      out.droppedJobs = goneJobs;
      changed = true;
    }
  }

  const gone = [...before.keys()].filter((name) => !after.has(name));

  // A row the tab was TOLD about (by a row frame the last push never knew of) that the new state no longer has: it
  // has to be named, or the page keeps a row nothing will ever repaint. `drop` frames normally carry this; the ledger
  // is the belt to that brace, and a drop for a row already gone is a no-op on the page.
  if (printOf) {
    const sent = new Set(droppedRows.map((d) => rowKey(d.project, d.path)));
    for (const [name, project] of after) {
      for (const row of Array.isArray(project.worktrees) ? project.worktrees : []) sent.add(rowKey(name, row.path));
    }
    for (const key of printOf.keys()) {
      if (sent.has(key)) continue;
      const at = key.indexOf("::");
      droppedRows.push({ project: key.slice(0, at), path: key.slice(at + 2) });
    }
  }
  if (gone.length) {
    out.droppedProjects = gone;
    changed = true;
  }
  if (projects.length) {
    out.projects = projects;
    changed = true;
  }
  if (rows.length) {
    out.rows = rows;
    changed = true;
  }
  if (droppedRows.length) {
    out.droppedRows = droppedRows;
    changed = true;
  }
  if (gone.length) {
    out.droppedProjects = gone;
    changed = true;
  }
  return changed ? out : null;
}

// ---- THE SEQUENCE A TICK IS NUMBERED WITH (queue row 1343) --------------------------------------
//
// WHAT WAS STILL WHOLE. Since row 1277 a stream PUSH is a delta, but the read the page makes on its own clock
// (`/api/state`, the resync) answered the whole 4.45 MB board every tick: 846 ms of this process's only thread to
// serialise a frame of which about 1.3 percent (59,021 of 4,550,325 bytes) differs from the one before it. The page
// already applies the delta shape (`applySnapshotDelta`), so what the tick lacked was not a shape, it was a way to
// say WHICH state the reader holds: without that, a delta would be a guess about what to leave out.
//
// So a frame carries a `seq`, and this module keeps what every sequence number means. It is the same comparison
// `snapshotDelta` makes, answered from VERSIONS instead of one baseline: every unit of the frame (a pane, a project's
// existence, one project field, one row, one job card) carries the sequence at which it last changed, and the delta
// for a client at `n` is every unit whose sequence is above `n` plus the drops recorded since. A unit that has not
// moved since `n` is exactly what the client holds, so it is not sent - and that question costs a walk of the units
// (tens of thousands of integer comparisons), never a serialise of the frame.
//
// WHAT IT COSTS, AND WHERE IT IS PAID. `observe` fingerprints the state ONCE per state, not once per tick: the same
// snapshot object answers with the same sequence (the cache hands the same object until something invalidates it), and
// the push path pays that pass already (`snapshotRowPrints` + `snapshotBaseline` in `broadcastSnapshot`). A tick that
// finds the object it observed last time is a lookup and a walk; the stringify of the whole frame does not run at all.
//
// FORGETTING IS A REFUSAL, NOT A GUESS. `since` answers null - the caller sends the full frame - when the number is
// not one this process issued (a tab from before a restart, a number from the future) and when a DROP was evicted
// from the tombstone ring, because a client behind an evicted drop could be left drawing a row the server no longer
// has. Everything else about a missed sequence is self-correcting: a unit's version is its LAST change, so no number
// of intermediate changes can be lost, only the drops can, and those are counted.
export const STATE_SEQUENCE_TOMBSTONES = 512;

// The unit keys. Local to this module, like `rowKey` above: the wire carries the frame's own shape, never these.
const PANE_AT = (key) => `\u0000pane\u0000${key}`;
const PROJECT_AT = (name) => `\u0000project\u0000${name}`;
const FIELD_AT = (name, key) => `\u0000field\u0000${name}\u0000${key}`;
const JOB_AT = (id) => `\u0000job\u0000${id}`;

/**
 * The sequence a fleet of pollers is numbered with. Pure: no clock, no store, no socket. `observe` is handed the
 * snapshot the composition root is about to serve, `since` is asked what a client at a sequence number is missing.
 *
 * `base` is the floor this numbering starts at, and it is what makes a number say WHICH process issued it (queue row
 * 1354). The composition root passes the boot clock scaled up, so a number from a process that booted earlier is
 * always below this one's floor and `since` refuses it instead of answering a difference measured from a state the
 * client has never held. Zero - the default - is the numbering a test uses, where there is only one process.
 */
export function createStateSequence({ tombstones = STATE_SEQUENCE_TOMBSTONES, base = 0 } = {}) {
  const floor = Number.isInteger(base) && base > 0 ? base : 0;
  let seq = floor;
  let units = new Map(); // key -> { kind, project, field, path, id, print, seq }
  // The object `observe` was last handed: its values are what a later `since` puts on the wire, so it is the default
  // a caller that observed and then asks gets, and it is never a second source of truth about what changed.
  let current = null;
  // The drops, oldest first, with the sequence at which each happened. Bounded: what a ring cannot hold is a
  // sequence this module must refuse (see `since`), because a client behind an evicted drop may be drawing a row
  // that has left the board.
  const graves = [];
  let forgottenBefore = 0; // the newest drop this ring has evicted; a client below it cannot be answered exactly
  const seen = new WeakMap(); // snapshot object -> the sequence it was read at
  // Every value this sequence serialised itself, and the bytes its units retain. The count is what a caller compares
  // against the rows it handed in: a pass that reuses the caller's prints reads 0 where a pass that prints the board
  // reads one a row, which is the cost row 1822 went looking for.
  let printed = 0;
  const printValue = (value) => {
    printed += 1;
    return fingerprint(value);
  };

  /**
   * Number a state. `rowPrints` and `baseline` are optional, and both are measurements of THIS state that the caller
   * already took: `snapshotRowPrints(snapshot)` (the ledger the push keeps, keyed exactly as this module keys a row)
   * and `snapshotBaseline(snapshot)` (a print per pane, per project field and per job card, taken a few microseconds
   * earlier on the same state). A unit the caller measured is READ, not serialised again - the second string is a
   * duplicate of the first, not a second opinion. A unit neither of them carries - a row with no path, a caller that
   * measured a different state - is printed here, because a sequence must never say "unchanged" about a value it did
   * not measure.
   */
  function observe(snapshot, { rowPrints = null, baseline = null } = {}) {
    if (!snapshot || typeof snapshot !== "object") return seq;
    const known = seen.get(snapshot);
    if (known !== undefined) {
      current = snapshot;
      return known;
    }
    // THE BASELINE'S OWN PRINTS, when it is one this module built. `BASELINE_MARK` is the only guard there can be:
    // a baseline describes the state it was taken from, so a caller that hands another state's baseline is handing a
    // wrong sequence, which is exactly why the push hands the one it built from this state on the line above.
    const measured = baseline && baseline[BASELINE_MARK] === true ? baseline : null;
    const fieldPrints = measured ? new Map(measured.projects.map((project) => [project.name, project.fields])) : null;
    const jobPrints = measured ? new Map(measured.jobs.map((job) => [job.id, job.print])) : null;
    const reused = (value, handed) => (handed === undefined ? printValue(value) : handed);
    const next = new Map();
    const put = (key, unit) => next.set(key, unit);
    for (const key of Object.keys(snapshot)) {
      if (key === "projects" || key === "jobs" || key === "generatedAt") continue;
      const handed = measured && Object.prototype.hasOwnProperty.call(measured.panes, key) ? measured.panes[key] : undefined;
      put(PANE_AT(key), { kind: "pane", key, print: reused(snapshot[key], handed), seq: 0 });
    }
    for (const project of Array.isArray(snapshot.projects) ? snapshot.projects : []) {
      if (!project || typeof project !== "object" || !project.name) continue;
      // A project's EXISTENCE is a unit of its own: the page has to BUILD a section it was never told about, and
      // `added` on the frame is how it knows (`renderAll`). Its rows are new too, so they travel beside it.
      put(PROJECT_AT(project.name), { kind: "project", project: project.name, print: "present", seq: 0 });
      const fields = fieldPrints ? fieldPrints.get(project.name) || null : null;
      for (const key of Object.keys(project)) {
        if (key === "worktrees" || key === "name") continue;
        const handed = fields && Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : undefined;
        put(FIELD_AT(project.name, key), { kind: "field", project: project.name, field: key, print: reused(project[key], handed), seq: 0 });
      }
      for (const row of Array.isArray(project.worktrees) ? project.worktrees : []) {
        if (!row || !row.path) continue;
        const key = rowKey(project.name, row.path);
        // THE CALLER'S PRINT, WHEN IT MEASURED THIS ROW. `rowPrints` comes from `snapshotRowPrints` on this state, so
        // its answer is this module's own: the reuse changes which string is held, never what it says.
        const handed = rowPrints && typeof rowPrints.get === "function" ? rowPrints.get(key) : undefined;
        put(key, { kind: "row", project: project.name, path: row.path, print: reused(row, handed), seq: 0 });
      }
    }
    for (const job of Array.isArray(snapshot.jobs) ? snapshot.jobs : []) {
      if (!job || job.id === undefined || job.id === null) continue;
      const handed = jobPrints ? jobPrints.get(job.id) : undefined;
      put(JOB_AT(job.id), { kind: "job", id: job.id, print: reused(job, handed), seq: 0 });
    }
    const nextSeq = seq + 1;
    let moved = false;
    for (const [key, unit] of next) {
      const held = units.get(key);
      // An unchanged unit keeps the sequence at which it last moved: that number is the whole comparison, and
      // rewriting it here would make every unit look new on every state.
      if (held && held.print === unit.print) {
        unit.seq = held.seq;
        continue;
      }
      unit.seq = nextSeq;
      moved = true;
    }
    for (const [key, held] of units) {
      if (next.has(key)) continue;
      graves.push({
        key,
        kind: held.kind,
        project: held.project,
        path: held.path,
        id: held.id,
        seq: nextSeq,
      });
      moved = true;
    }
    while (graves.length > tombstones) {
      const evicted = graves.shift();
      if (evicted.seq > forgottenBefore) forgottenBefore = evicted.seq;
    }
    units = next;
    if (moved) seq = nextSeq;
    current = snapshot;
    seen.set(snapshot, seq);
    return seq;
  }

  /**
   * The frame that takes a client holding `n` to `snapshot`, in the shape `snapshotDelta` writes, or null when this
   * sequence cannot answer for `n` exactly - an unissued number, or one behind a drop the ring has forgotten.
   * `snapshot` defaults to the object last handed to `observe`, whose values are what the frame carries.
   */
  function since(n, snapshot = current) {
    if (!Number.isInteger(n) || n < floor || n > seq) return null;
    if (n < forgottenBefore) return null;
    if (!snapshot || typeof snapshot !== "object") return null;
    const out = { delta: true, since: n, seq };
    if (snapshot.generatedAt) out.generatedAt = snapshot.generatedAt;
    let changed = false;
    // The projects that lost a row: their own chip row counts the rows, so the page has to repaint it even when no
    // field of the project moved (this is why `snapshotDelta` sends a bare `{ name }` entry for the same case).
    const lostRows = new Set();
    for (const grave of graves) if (grave.seq > n && grave.kind === "row") lostRows.add(grave.project);
    const projectUnits = [];
    const rows = [];
    for (const project of Array.isArray(snapshot.projects) ? snapshot.projects : []) {
      if (!project || typeof project !== "object" || !project.name) continue;
      const exists = units.get(PROJECT_AT(project.name));
      const fields = { name: project.name };
      let touched = lostRows.has(project.name);
      // A project the client was never told about has to be BUILT by the page, not merged into a section that is
      // not there, so the flag travels with its fields exactly as it does on `snapshotDelta`'s frame.
      if (exists && exists.seq > n) {
        fields.added = true;
        touched = true;
      }
      for (const key of Object.keys(project)) {
        if (key === "worktrees" || key === "name") continue;
        const unit = units.get(FIELD_AT(project.name, key));
        if (!unit || unit.seq <= n) continue;
        fields[key] = project[key];
        touched = true;
      }
      if (touched) projectUnits.push(fields);
      for (const row of Array.isArray(project.worktrees) ? project.worktrees : []) {
        if (!row || !row.path) continue;
        const unit = units.get(rowKey(project.name, row.path));
        if (unit && unit.seq > n) rows.push({ project: project.name, row });
      }
    }
    for (const key of Object.keys(snapshot)) {
      if (key === "projects" || key === "jobs" || key === "generatedAt") continue;
      const unit = units.get(PANE_AT(key));
      if (!unit || unit.seq <= n) continue;
      out[key] = snapshot[key];
      changed = true;
    }
    const jobs = [];
    for (const job of Array.isArray(snapshot.jobs) ? snapshot.jobs : []) {
      if (!job || job.id === undefined || job.id === null) continue;
      const unit = units.get(JOB_AT(job.id));
      if (unit && unit.seq > n) jobs.push(job);
    }
    const droppedRows = [];
    const droppedProjects = [];
    const droppedJobs = [];
    for (const grave of graves) if (grave.seq > n && grave.kind === "project") droppedProjects.push(grave.project);
    // A project that left takes its rows with it on the page (applySnapshotDelta removes them beside it), so their
    // own drops are not named: a name already gone is bytes that say nothing.
    const goneProjects = new Set(droppedProjects);
    for (const grave of graves) {
      if (grave.seq <= n) continue;
      if (grave.kind === "row") {
        if (goneProjects.has(grave.project)) continue;
        droppedRows.push({ project: grave.project, path: grave.path });
      } else if (grave.kind === "job") droppedJobs.push(grave.id);
      else continue;
      changed = true;
    }
    if (jobs.length) {
      out.jobs = jobs;
      changed = true;
    }
    if (droppedJobs.length) out.droppedJobs = droppedJobs;
    if (projectUnits.length) {
      out.projects = projectUnits;
      changed = true;
    }
    if (rows.length) {
      out.rows = rows;
      changed = true;
    }
    if (droppedRows.length) out.droppedRows = droppedRows;
    if (droppedProjects.length) out.droppedProjects = droppedProjects;
    // Always a frame: a tick that has nothing to say still says which sequence it is at, so the client's next tick
    // is measured from THIS state rather than from the one before it.
    return out;
  }

  return {
    /** The current sequence: what a frame served now carries. */
    current() {
      return seq;
    },
    observe,
    since,
    /** Units and drops held, for a log line or a test that has to see the ring's bound. */
    stats() {
      // THE BYTES THE UNITS RETAIN (queue row 1822). One print per row is 6.2 MB on the live board, and until this
      // figure existed the panel's retained readout named the ledger beside it (clientRowPrints) and not this map, so
      // the largest holder of row-print text was the one set nobody could see. Measured the way server.js's
      // smallMapBytes measures: both halves of every entry plus a fixed per-entry overhead.
      let printBytes = 0;
      let rows = 0;
      for (const [key, unit] of units) {
        printBytes += key.length * 2 + String(unit.print).length * 2 + 64;
        if (unit.kind === "row") rows += 1;
      }
      return { seq, floor, units: units.size, rows, printBytes, printed, tombstones: graves.length, forgottenBefore };
    },
  };
}
