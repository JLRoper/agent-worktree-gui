// public/board/replies.js - THE BARREL of the reply box's draft, queue, render and send paths, and the module contract
// every one of them is written against.
//
// WHY THIS PATH IS STILL HERE. This was one 1,219-line file. Row 1271 asked for it split at real seams, and for this
// file to stay the name the shell loads, public/app.js re-exports on window.WMApp.replies, and every test reads, so no
// page, script tag order or import has to change with it. The behaviour now lives in four pieces under
// public/board/replies/, and public/index.html loads them BEFORE this file:
//
//   drafts.js   the draft a press consumes: the three stores, the one clear, the restore a refusal makes, the box a
//               press belongs to, and what a rebuilt box comes back as.
//   queue.js    the held reply and the queue that owes it a turn: the entry, the panel's record, the reconcile, the
//               drain and the two ways an entry goes.
//   render.js   what the card shows: the face of a press in flight, the two offers Enter obeys, the held-reply line
//               and the editor that can only revert on a click away.
//   send.js     the two things the box's buttons do: sendReply and steerTurn, with the press order row 1271 fixed.
//
// THE LOAD CONTRACT, unchanged. public/index.html loads CLASSIC scripts, so the page is one global scope: a top-level
// `function` in a piece is a window property and a top-level `let` there is a binding every other script reads by bare
// name. Each piece DECLARES ONLY - nothing in any of them reads a `state` field or an app.js binding while it loads -
// so sitting before app.js costs nothing and cannot land in a temporal dead zone. public/app.js re-exports these names
// on window.WMApp.replies, which is the door public/render-jobs.js, public/render-projects.js, public/assistant.js and
// public/core/sse.js already reach for.
//
// WHAT STAYED IN app.js: `state.justSent = state.justSent || new Map()` beside the state literal it hangs off, and the
// two delegated listeners the held reply's editor owns. Both are load-time wiring, and both call these functions by
// bare name at event time.
//
// THE ONE THING THIS FILE DOES is the load check below. A page that lost a piece - a tag removed, a name typo'd - would
// otherwise fail inside an event handler with a bare ReferenceError that names nothing useful; this says which piece is
// missing and where the shell is supposed to load it, once, at load, and lets the rest of the page come up.

// The four pieces' entry points, one per seam: enough to prove every file ran, and nothing a repaint reads.
const REPLY_PIECES = [
  ["drafts.js", ["clearSentDraft", "restoreSentDraft", "pressBoxFor", "restoreBoxDraftFor"]],
  ["queue.js", ["queueReply", "queueReplyFromBox", "drainReplyQueue", "applyHeldReplies"]],
  ["render.js", ["paintQueueWait", "ghostTurnHtml", "openQueuedEdit"]],
  ["send.js", ["sendReply", "steerTurn", "steerFromBox"]],
];
for (const [file, names] of REPLY_PIECES) {
  const missing = names.filter((name) => typeof window[name] !== "function");
  if (missing.length) {
    // Loud, and not a throw: the rest of the panel still comes up, and the console names the file and the fix.
    console.error(
      `board/replies.js: the replies module is incomplete - ${missing.join(", ")} did not load from` +
        ` public/board/replies/${file}. public/index.html must load drafts.js, queue.js, render.js and send.js before` +
        " this file.",
    );
  }
}
