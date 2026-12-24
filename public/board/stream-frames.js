// board/stream-frames.js - the reader that watches the page's one EventSource for snapshot frames and says which of
// them is the boot's cached frame: the marker note, the stream the reader is already on, and the watch that adds
// the one listener. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane, and every card that touches the board serialises behind whichever
// card holds it; row 1361 is its split into modules, and this is its fifteenth cut. The seam is rank 7 of
// docs/reports/appjs-seams-2026-12-24.html's map of the remaining seams, "The stream's frame reader", measured there
// as 25 lines at 6222-6246 when the file was 13,435 lines, with the verdict "CUTTABLE, small". Re-measured on this
// base it is public/app.js:5041-5070: 30 lines, 3 top-level names and no load-time statement at all. This reading's
// 30 and the document's 25 differ by the two comment blocks the run carries; the three names are the same.
//
// IT IS A MOVE, NOT A CONVERSION. No import, no export, no rename, no body rewritten, no line reordered. The 30
// moved lines are byte-identical to the base span, in the base's order, one contiguous run: the marker comment at
// public/app.js:5041 through watchStreamFrames' closing brace at 5070.
//
// WHAT IS HERE
//
//   the marker   noteStreamFrame reads the first key of a snapshot's bytes and nothing else: a snapshotFrame key
//                means the last process assembled this text, and its absence means this process did, which is what
//                the config line prints.
//   the stream   frameStream is the EventSource this reader is already attached to. connect() builds a new one on a
//                resume, so the watch re-attaches once per connect and never twice to the same stream.
//   the watch    watchStreamFrames adds one snapshot listener, at the connect() call and never after its promise,
//                because the cached frame is the FIRST snapshot the page is handed.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js. Nothing here runs at load: the three
// declarations only declare, and the listener is added when watchStreamFrames is called, from connect() and from the
// boot's queueMicrotask in app.js. Every name read from outside is read inside a body, at call time: state and
// paintConfigLine from public/app.js, and frameMarkerOf from public/board-scaffold.js, which the shell loads long
// before this file. Nothing stays behind in app.js: both call sites are already calls by bare name.
// THE MARKER ARRIVES INSIDE THE FRAME, AND THE FRAME IS THE STREAM'S OWN (queue row 1326). A boot's first paint is
// the text the last process assembled, carrying `snapshotFrame: { cached, at, ageMs }` as its first key; the frame
// this process builds carries no such field at all (lib/snapshot-cache.js). So a markerless frame is not "unknown":
// it is this panel's own assembly, which is exactly what replaced the cached one. `text` is the event's own bytes,
// and frameMarkerOf reads the first key without parsing the megabytes behind it.
function noteStreamFrame(text) {
  const marker = frameMarkerOf(text);
  if (marker) {
    state.frame = { cached: true, at: marker.at, ageMs: marker.ageMs, seenAt: Date.now() };
    paintConfigLine();
    return;
  }
  // A delta is this process's own build too: the server answers the cached frame only while it has built nothing.
  if (state.frame && state.frame.cached) {
    state.frame = { cached: false, at: null, ageMs: null, seenAt: Date.now() };
    paintConfigLine();
  }
}

// The EventSource a frame reader is already on. connect() builds a new one on a resume, so this rides every connect.
let frameStream = null;
function watchStreamFrames() {
  const es = state.es;
  if (!es || typeof es.addEventListener !== "function" || frameStream === es) return;
  frameStream = es;
  // The cached frame is the FIRST snapshot this page is handed, so this is attached before that frame arrives - at
  // the connect() call, never after its promise. One more listener on the stream the page already holds; it reads a
  // prefix and nothing else, and every later frame is a 20-character compare.
  es.addEventListener("snapshot", (e) => noteStreamFrame(e.data));
}
