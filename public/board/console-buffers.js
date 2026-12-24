// board/console-buffers.js - a turn's console lines: the tab's own buffer of the frames it watched
// arrive, the merge that repairs that buffer from the turn's record, and the ceiling on how many turn
// buffers the tab holds. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane of 12,582 lines, and
// docs/reports/appjs-seams-2026-12-24.html measures this block as rank 3 of the seams left in it: 4
// top-level names, not one line that runs at load beyond a literal `const`, and not one caller that has
// to change. It is a MOVE, not a module conversion - not one body was rewritten and not one call site was
// touched. The shape is cut 1's (public/board/banner.js), cut 3's (public/board/question.js) and cut 5's
// (public/board/rate-history.js): a classic script loaded before app.js, whose top-level declarations are
// page-wide, and one window.WMApp door in app.js that re-exports the same names.
//
// WHAT IS HERE
//
//   the buffer    jobLines(id) hands one turn's lines to every renderer: the tab's own array when it
//                 watched the turn stream, and the record's own 60-line tail when it did not - a reload,
//                 or a card for a turn that settled before this page opened. Reading the tail from the
//                 record instead of copying it into a second array is what keeps it from being retained
//                 twice (measured: 60 extra line objects per turn on a 240-turn board).
//   the repair    reconcileJobLines(id, own) merges the record's lines into that buffer BY LID after a
//                 dropped stream, a reconnect or a panel restart, and renews the screen's licence to
//                 repaint when it changed what the console draws. It only ever inserts a line or repairs
//                 the words of one, so nothing already drawn is reordered and no lid is added twice.
//   the ceiling   MAX_TURN_BUFFERS and trimJobLines(): the per-turn caps bound ONE turn, and this bounds
//                 the tab. The newest buffers stay; a settled turn past the ceiling draws its record's
//                 tail, exactly the console a reload gives it, and a live turn is never evicted.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js, which calls these names by
// bare name and re-exports them on window.WMApp.consoleBuffers. Nothing here runs at load: the four
// declarations only declare, so the tag position costs nothing and nothing here waits on boot. The names
// it reads elsewhere (`state` from app.js, `turnLive` from /board-scaffold.js, `consoleMdIsProse` and
// `consoleMdPhysicalLines` from /core/console-markdown.js) are read at CALL time, after every script has
// loaded. The `agents` section header the block sat under stays in app.js: four test slices read the page
// between it and the next header, and moving it would move their markers for no gain.
//
// WHAT MOVED, BYTE FOR BYTE: the 165 lines from jobLines' own comment through trimJobLines' closing brace,
// LF sha256 dff53ed35d7bf65a89076b721bc044aa05cd25b274fd9eeef4c8cb1bb4381ff7.

// A turn's console buffer. A turn the tab has watched streaming has an array of its own in `state.jobLines`; a turn
// it has not - a reload, a card for a turn that settled before this page opened - draws the record's own tail, which
// is the same 60 lines a reload has always shown. Reading it from the record instead of copying it into a second
// array is what keeps a settled turn's tail from being retained twice (measured: 60 extra line objects per turn on a
// 240-turn board).
//
// A buffer is the tab's copy of the frames it watched arrive, and a frame it never received is a line it never had.
// So the read reconciles the buffer with the record before handing it out: `reconcileJobLines` is the one door every
// renderer goes through (turnBody, paintStreamConsole, the condensed console), and the seam is closed for all of them
// at once.
function jobLines(id) {
  const own = state.jobLines.get(id);
  if (!own) {
    const rec = state.jobs.get(id);
    return Array.isArray(rec?.lines) ? rec.lines : [];
  }
  reconcileJobLines(id, own);
  return own;
}

// THE SEAM BETWEEN THE RECORD AND THE BUFFER (docs/reports/console-reply-text-3.43.21.html). A turn's reply reaches
// the page only as a `jobline` frame (lib/jobs.js push / flushText), so a tab that missed frames - a dropped stream,
// a reconnect, a panel restart - keeps a buffer with the hole in it and never receives those lines again. The record
// in `state.jobs` is repaired by the next frame or snapshot and holds them. Nothing merged the two: updateJob
// (public/board/conversation.js) merges the record and says why it does not copy the lines, applyJobDelta and
// applyJobSnapshot (public/settings.js) release buffers and never reconcile them, and this read preferred the buffer.
// The console drew the tool rows and the reasoning and lost the answer, until a reload - which has no buffer - drew
// the record. The report reproduces it on a served panel: six recorded lids in the record and in no console buffer.
//
// The merge is BY LID, and it only ever inserts a line, or repairs the words of one: a line the buffer holds keeps
// its place, so nothing already drawn is reordered, and a lid the buffer already carries is never added twice. A
// record line goes in front of the next buffer line the record also carries, which is where the frames would have put
// it. A record line with no lid is left alone: it cannot be keyed, and adding it on every read is the duplicate this
// exists to prevent.
//
// The stamp is the record OBJECT the buffer was last reconciled against. `state.jobs` holds a new object for every
// frame and every snapshot (updateJob merges into a fresh object, applyJobSnapshot stores the frame's own), so this
// runs once per record delivery, not once per row drawn.
function reconcileJobLines(id, own) {
  const rec = state.jobs.get(id);
  if (!rec || !Array.isArray(rec.lines) || !rec.lines.length) return 0;
  if (!state.jobLinesRec) state.jobLinesRec = new WeakMap();
  if (state.jobLinesRec.get(own) === rec) return 0;
  state.jobLinesRec.set(own, rec);
  // A live turn's buffer is the fresher copy: the frames arriving now are the record's own future. The settle brings
  // a new record object, and that is the delivery this waits for.
  if (turnLive(rec)) return 0;
  // A line is keyed by its lid, and a prose line's physical segments carry `<lid>.N` (core/console-markdown.js
  // consoleMdPhysicalLines), so a buffer line counts for its own lid and for the lid it was split from - the same
  // test job-line.js `recordJobLine` uses to find a line it already holds.
  const base = (line) => (line && line.lid != null && line.lid !== "" ? String(line.lid) : "");
  const root = (lid) => {
    const dot = lid.indexOf(".");
    return dot > 0 ? lid.slice(0, dot) : lid;
  };
  const at = new Map();
  rec.lines.forEach((line, i) => {
    const lid = base(line);
    if (lid && !at.has(lid)) at.set(lid, i);
  });
  const held = new Set();
  for (const line of own) {
    const lid = base(line);
    if (!lid) continue;
    held.add(lid);
    held.add(root(lid));
  }
  // The record's copy of a paragraph the gap cut short: the rows a reload draws, which are the line's physical lines.
  // Only a buffer copy that is a strict beginning of the record's words is replaced - anything else is a different
  // line, and rewriting it would draw words this tab never had a frame for in place of words it did.
  const grown = (recordLine, run) => {
    if (typeof consoleMdIsProse !== "function" || !consoleMdIsProse(recordLine.kind)) return null;
    const was = run.map((line) => String(line?.text ?? "")).join("\n");
    const now = String(recordLine.text ?? "");
    if (now.length <= was.length || !now.startsWith(was)) return null;
    return consoleMdPhysicalLines([recordLine]);
  };
  const out = [];
  let pos = 0;
  let added = 0;
  let tailPlaced = false;
  const takeRecord = (i) => {
    const line = rec.lines[i];
    const lid = base(line);
    if (!lid || held.has(lid)) return;
    held.add(lid);
    held.add(root(lid));
    out.push(line);
    added += 1;
  };
  for (let o = 0; o < own.length; o += 1) {
    const line = own[o];
    const lid = base(line);
    const i = lid && at.has(lid) ? at.get(lid) : -1;
    if (i >= 0 && i >= pos) {
      for (let k = pos; k < i; k += 1) takeRecord(k);
      pos = i + 1;
      // The run of this line's own physical segments, which sit side by side in the buffer.
      let n = 1;
      while (o + n < own.length && base(own[o + n]).startsWith(`${lid}.`)) n += 1;
      const segs = grown(rec.lines[i], own.slice(o, o + n));
      if (segs) {
        out.push(...segs);
        added += segs.length;
        o += n - 1;
      } else out.push(line);
      tailPlaced = true;
    } else {
      // A buffer line the record does not carry: an older line the record's 60-line window has dropped, or a row the
      // record released at settle. It keeps its place, and the record's remaining lines are not placed behind it
      // unless their lids say they belong there (below).
      out.push(line);
      tailPlaced = false;
    }
  }
  if (pos < rec.lines.length) {
    // The lines the record carries after the last one the buffer holds. They belong at the buffer's tail when the
    // record places that tail, or when the lids say the buffer stops before the record's window does. Otherwise the
    // position is not known and they are left out: drawing an answer under a row the record places above it is the
    // defect answer-reaches-console.test.js exists for.
    const lastLid = base(own[own.length - 1]);
    const firstLeft = base(rec.lines[pos]);
    const behind =
      Boolean(lastLid) &&
      Boolean(firstLeft) &&
      /^\d+$/.test(lastLid) &&
      /^\d+$/.test(firstLeft) &&
      Number(lastLid) < Number(firstLeft);
    if (tailPlaced || behind) for (let k = pos; k < rec.lines.length; k += 1) takeRecord(k);
  }
  // Mutated in place, never replaced: the array is what a card, a peek and a stream repaint are already holding.
  if (added) {
    own.splice(0, own.length, ...out);
    // The merge changed what the console draws, so the screen's licence to repaint is renewed: paintStreamConsole
    // (public/board/console-rows.js) skips a console whose own appends have drawn the current version, and a line
    // that arrived here rather than through a frame is exactly the text that gate would otherwise keep off screen.
    if (!state.jobLineVersion) state.jobLineVersion = new Map();
    state.jobLineVersion.set(id, (state.jobLineVersion.get(id) || 0) + 1);
  }
  return added;
}


// The per-turn caps bound ONE turn (public/board/console.js trims a buffer to 600, the number lib/jobs.js keeps), and
// they say nothing about a tab that has watched hundreds of turns: every one of them keeps its array for the life of
// the page. This is the ceiling on how many turn buffers the tab holds, newest first. A settled turn past it draws
// its record's tail - exactly the console a reload gives it - so eviction costs nothing that a refresh would not
// have cost anyway. A live turn is never evicted: its buffer is where the frames arriving now are going.
const MAX_TURN_BUFFERS = 120;

function trimJobLines() {
  if (state.jobLines.size <= MAX_TURN_BUFFERS) return 0;
  let dropped = 0;
  for (const id of [...state.jobLines.keys()]) {
    if (state.jobLines.size <= MAX_TURN_BUFFERS) break;
    // Map order is the order the buffers were first written, which for a board is the order the turns started.
    if (turnLive(state.jobs.get(id))) continue;
    state.jobLines.delete(id);
    // A turn that just went back to its record's 60-line tail draws a different window: a stream repaint that was
    // skipped for a live turn must not now be skipped for this one.
    if (state.jobLineVersion) state.jobLineVersion.set(id, (state.jobLineVersion.get(id) || 0) + 1);
    dropped += 1;
  }
  return dropped;
}
